// Request log: every public API call and every route an MCP tool runs, kept for the
// log retention setting. API key tokens and attachment contents are redacted, bodies are clipped.
import { Hono, type MiddlewareHandler } from 'hono';
import type { LogDetail, LogEntry, Page } from '../../../web/src/lib/types';
import { type AppEnv, type Ctx, daysAgo, fail, newId, now } from '../lib/app';
import { getConfig } from '../lib/config';

export interface LogInput {
  method: string;
  path: string;
  status: number;
  source: string;
  viaMcp: boolean;
  keyName: string | null;
  requestBody: string;
  responseBody: string;
  durationMs: number;
}

const LIMIT = 8000;
const clip = (s: string) => (s.length > LIMIT ? `${s.slice(0, LIMIT)}…` : s);
const redact = (s: string) =>
  s.replace(/("(?:token|content)"\s*:\s*)"(?:[^"\\]|\\.)*"/g, '$1"[redacted]"');

/** Stores one entry and drops the ones past retention (an index range delete, usually empty). */
export async function writeLog(env: Env, e: LogInput) {
  const days = Number((await getConfig(env.DB)).log_retention_days ?? 30);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO request_logs (id, method, path, status, source, via_mcp, key_name, request_body,
         response_body, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId(),
      e.method,
      e.path,
      e.status,
      e.source,
      e.viaMcp ? 1 : 0,
      e.keyName,
      clip(redact(e.requestBody)),
      clip(redact(e.responseBody)),
      e.durationMs,
      now(),
    ),
    env.DB.prepare('DELETE FROM request_logs WHERE created_at < ?').bind(daysAgo(days)),
  ]);
}

/** Runs `work` after the response when the request has an execution context. */
export async function later(c: Ctx, work: Promise<unknown>) {
  const logged = work.then(
    () => undefined,
    (e) => console.error('request log', e),
  );
  try {
    c.executionCtx.waitUntil(logged);
  } catch {
    await logged;
  }
}

/** "resend-node:4.1.0" → "resend-node 4.1", "curl/8.7.1" → "curl 8.7" */
function sourceOf(ua: string | undefined) {
  const m = ua?.match(/^([\w.-]+)[:/]v?(\d+)(?:\.(\d+))?/);
  if (m) return m[3] ? `${m[1]} ${m[2]}.${m[3]}` : `${m[1]} ${m[2]}`;
  return ua?.split(/\s/)[0]?.slice(0, 40) || 'unknown';
}

/** Logs the public API. Mounted before the routes, so it sees the key requireKey resolved. */
export const logRequests: MiddlewareHandler<AppEnv> = async (c, next) => {
  const started = Date.now();
  const method = c.req.method;
  const requestBody = method === 'GET' || method === 'HEAD' ? '' : await c.req.raw.clone().text();
  await next();
  const url = new URL(c.req.url);
  // Read once and rebuild: a cloned body only drains as fast as the client reads the original.
  const responseBody = await c.res.text();
  c.res = new Response(responseBody, c.res);
  await later(
    c,
    writeLog(c.env, {
      method,
      path: url.pathname + url.search,
      status: c.res.status,
      source: sourceOf(c.req.header('user-agent')),
      viaMcp: false,
      keyName: c.get('key')?.name ?? null,
      requestBody,
      responseBody,
      durationMs: Date.now() - started,
    }),
  );
};

interface LogRow {
  id: string;
  method: LogEntry['method'];
  path: string;
  status: number;
  source: string;
  via_mcp: number;
  key_name: string | null;
  duration_ms: number;
  created_at: string;
  request_body: string;
  response_body: string;
}

const toEntry = (r: LogRow): LogEntry => ({
  id: r.id,
  method: r.method,
  path: r.path,
  status: r.status,
  source: r.source,
  viaMcp: r.via_mcp === 1,
  keyName: r.key_name,
  createdAt: r.created_at,
  durationMs: r.duration_ms,
});

const SINCE = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** Mounted at /api/logs, behind the owner check. */
export const dashboardLogs = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { status, source, key, q, since } = c.req.query();
    const where: string[] = [];
    const args: unknown[] = [];
    if (status === 'errors') where.push('status >= 400');
    if (status === '2xx') where.push('status < 300');
    if (source === 'mcp') where.push('via_mcp = 1');
    if (source === 'sdk') where.push('via_mcp = 0');
    if (key) {
      where.push('key_name = ?');
      args.push(key);
    }
    if (q) {
      where.push('(id LIKE ? OR path LIKE ?)');
      args.push(`${q}%`, `%${q}%`);
    }
    if (since) {
      const m = since.match(/^(\d+)([mhd])$/);
      if (!m) fail(422, 'validation_error', 'since is like 30m, 1h or 7d');
      const unit = m[2] as keyof typeof SINCE;
      where.push('created_at >= ?');
      args.push(new Date(Date.now() - Number(m[1]) * SINCE[unit]).toISOString());
    }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [rows, total] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, method, path, status, source, via_mcp, key_name, duration_ms, created_at
           FROM request_logs ${sql} ORDER BY created_at DESC LIMIT 200`,
      )
        .bind(...args)
        .all<LogRow>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM request_logs ${sql}`)
        .bind(...args)
        .first<{ n: number }>(),
    ]);
    const page: Page<LogEntry> = { items: rows.results.map(toEntry), total: total?.n ?? 0 };
    return c.json(page);
  })
  .get('/:id', async (c) => {
    const row = await c.env.DB.prepare('SELECT * FROM request_logs WHERE id = ?')
      .bind(c.req.param('id'))
      .first<LogRow>();
    if (!row) fail(404, 'not_found', 'Log entry not found');
    const detail: LogDetail = {
      ...toEntry(row),
      requestBody: row.request_body,
      responseBody: row.response_body,
    };
    return c.json(detail);
  });
