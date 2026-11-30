// The MCP server: Streamable HTTP at /mcp, bearer tokens from auth/oauth.ts.
// Tools run the dashboard's own routes in-process, so an agent sees exactly what the owner sees,
// narrowed to the projects its grant allows. Only features that work today are exposed.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { Hono } from 'hono';
import { later, writeLog } from '../api/logs';
import { type AgentAuth, agentFromToken, resourceMetadataUrl } from '../auth/oauth';
import { type AppEnv, type Ctx, HttpError, now } from '../lib/app';

import { type Allowed, type Tool, type ToolCtx, tools } from './tools';

const clip = (s: string) => (s.length > 2000 ? `${s.slice(0, 2000)}…` : s);

async function run(tool: Tool, args: Record<string, unknown>, t: ToolCtx) {
  let data: unknown;
  let error: { name: string; message: string } | undefined;
  try {
    if (tool.write && t.agent.scope === 'read')
      throw new HttpError(
        403,
        'read_only_agent',
        `${tool.name} changes data; this agent was approved read-only. Reconnect it with full access.`,
      );
    data = await tool.run(args, t);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    error = { name: e.name, message: e.message };
  }
  const warnings = await t.call<unknown[]>('GET', '/warnings').catch(() => []);
  const result = { ...(error ? { error } : { data }), warnings };
  const at = now();
  await t.env.DB.batch([
    t.env.DB.prepare(
      'INSERT INTO tool_calls (grant_id, tool, args, result, ok, at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(
      t.agent.grantId,
      tool.name,
      clip(JSON.stringify(args)),
      clip(JSON.stringify(error ?? data ?? null)),
      error ? 0 : 1,
      at,
    ),
    t.env.DB.prepare(
      'UPDATE oauth_grants SET calls = calls + 1, last_call_at = ? WHERE id = ?',
    ).bind(at, t.agent.grantId),
  ]);
  return result;
}

function buildServer(t: ToolCtx) {
  const server = new McpServer({ name: 'sendmcp', version: '1' });
  for (const tool of tools)
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: !tool.write },
      },
      async (args: Record<string, unknown>) => {
        const res = await run(tool, args, t);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res) }],
          isError: 'error' in res,
        };
      },
    );
  return server;
}

async function allowedFor(db: D1Database, agent: AgentAuth): Promise<Allowed | null> {
  if (!agent.projects) return null;
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, d.name AS domain FROM projects p LEFT JOIN domains d ON d.project_id = p.id
        WHERE p.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(agent.projects))
    .all<{ id: string; name: string; domain: string | null }>();
  const allowed: Allowed = { ids: new Set(), names: new Set(), domains: new Set() };
  for (const r of results) {
    allowed.ids.add(r.id);
    allowed.names.add(r.name);
    if (r.domain) allowed.domains.add(r.domain);
  }
  return allowed;
}

/** POST/GET/DELETE /mcp. `dashboard` is the owner API without its Access check. */
export const mcpHandler = (dashboard: Hono<AppEnv>) => async (c: Ctx) => {
  const token = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const agent = token ? await agentFromToken(c.env.DB, token) : null;
  if (!agent) {
    c.header(
      'WWW-Authenticate',
      `Bearer resource_metadata="${resourceMetadataUrl(new URL(c.req.url).origin)}"`,
    );
    return c.json({ error: 'invalid_token', error_description: 'Connect the agent again' }, 401);
  }
  const env = c.env;
  const log: ToolCtx['log'] = async (e, started) =>
    later(
      c,
      writeLog(env, {
        ...e,
        source: agent.client,
        viaMcp: true,
        keyName: null,
        durationMs: Date.now() - started,
      }),
    );
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const started = Date.now();
    const requestBody = body === undefined ? '' : JSON.stringify(body);
    const res = await dashboard.request(
      // The real origin, so routes that save or build URLs from it (tracking) see this Worker's host.
      `${new URL(c.req.url).origin}${path}`,
      body === undefined
        ? { method }
        : { method, headers: { 'content-type': 'application/json' }, body: requestBody },
      env,
    );
    const text = res.status === 204 ? '' : await res.text();
    // The warnings every tool result carries are bookkeeping, not the agent's request.
    if (path !== '/warnings')
      await log({ method, path, status: res.status, requestBody, responseBody: text }, started);
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = data as { name?: string; message?: string } | null;
      throw new HttpError(
        res.status as 400,
        err?.name ?? 'error',
        err?.message ?? `HTTP ${res.status}`,
      );
    }
    return data as T;
  };
  const t: ToolCtx = { env, agent, allowed: await allowedFor(env.DB, agent), call, log };
  return createMcpHandler(() => buildServer(t)).fetch(c.req.raw);
};
