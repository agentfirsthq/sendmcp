// OAuth 2.1 for MCP clients: discovery, dynamic client registration, the consent
// handoff to /app/consent, PKCE codes and rotating refresh tokens. Tokens are opaque and stored
// hashed, so revoking an agent in the dashboard cuts it off on its next call (E08-04).
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Agent, ConsentRequest, ToolCall } from '../../../web/src/lib/types';
import { sha256 } from '../api/keys';
import { type AppEnv, type Ctx, fail, newId, notFound, now } from '../lib/app';
import { requireOwner } from './access';
import { random, s256 } from './signin';

const SCOPES = ['full', 'read'] as const;
export type Scope = (typeof SCOPES)[number];
const ACCESS_TTL_SEC = 3600;
const CODE_TTL_MS = 10 * 60_000;

/** An MCP client acting under one grant. `projects` null means every project. */
export interface AgentAuth {
  grantId: string;
  client: string;
  scope: Scope;
  projects: string[] | null;
}

const origin = (c: Ctx) => new URL(c.req.url).origin;
export const resourceMetadataUrl = (base: string) => `${base}/.well-known/oauth-protected-resource`;

/** The agent behind a live access token, or null. */
export async function agentFromToken(db: D1Database, token: string): Promise<AgentAuth | null> {
  const row = await db
    .prepare(
      `SELECT g.id, g.scope, g.projects, c.name FROM oauth_tokens t
         JOIN oauth_grants g ON g.id = t.grant_id JOIN oauth_clients c ON c.id = g.client_id
        WHERE t.token_hash = ? AND t.expires_at > ?`,
    )
    .bind(await sha256(token), now())
    .first<{ id: string; scope: Scope; projects: string | null; name: string }>();
  return (
    row && {
      grantId: row.id,
      client: row.name,
      scope: row.scope,
      projects: row.projects ? (JSON.parse(row.projects) as string[]) : null,
    }
  );
}

interface ClientRow {
  id: string;
  name: string;
  redirect_uris: string;
}

interface AuthorizeParams {
  client: ClientRow;
  redirectUri: string;
  challenge: string;
  state: string | undefined;
}

/**
 * Checks the authorization request. A bad client or redirect is shown to the owner and never
 * redirected (RFC 6749 §4.1.2.1); anything else goes back to the client as an error.
 */
async function authorizeParams(c: Ctx): Promise<AuthorizeParams | Response> {
  const q = c.req.query();
  const client = q.client_id
    ? await c.env.DB.prepare('SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?')
        .bind(q.client_id)
        .first<ClientRow>()
    : null;
  if (!client) fail(400, 'invalid_client', 'Unknown client_id. The agent has to register again.');
  const uris = JSON.parse(client.redirect_uris) as string[];
  const redirectUri = q.redirect_uri ?? (uris.length === 1 ? uris[0] : undefined);
  if (!redirectUri || !uris.includes(redirectUri))
    fail(400, 'invalid_request', 'redirect_uri is not one this client registered.');
  const params = { client, redirectUri, challenge: q.code_challenge ?? '', state: q.state };
  if (q.response_type !== 'code') return back(c, params, { error: 'unsupported_response_type' });
  if (!params.challenge || q.code_challenge_method !== 'S256')
    return back(c, params, {
      error: 'invalid_request',
      error_description: 'PKCE with code_challenge_method=S256 is required',
    });
  return params;
}

/** Redirects to the client with `params`, the state and the issuer (RFC 9207). */
function back(c: Ctx, a: Pick<AuthorizeParams, 'redirectUri' | 'state'>, params: object) {
  const to = new URL(a.redirectUri);
  for (const [k, v] of Object.entries(params)) to.searchParams.set(k, String(v));
  if (a.state) to.searchParams.set('state', a.state);
  to.searchParams.set('iss', origin(c));
  return c.redirect(to.toString(), 302);
}

const tokenError = (c: Ctx, error: string, description?: string) =>
  c.json({ error, ...(description && { error_description: description }) }, 400);

/** Issues an access token and a fresh refresh token for `grantId`, rotating out the old one. */
async function issueTokens(c: Ctx, grantId: string, scope: Scope) {
  const access = `mcp_${random()}`;
  const refresh = `mcpr_${random()}`;
  const at = now();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM oauth_tokens WHERE grant_id = ? AND expires_at <= ?').bind(
      grantId,
      at,
    ),
    c.env.DB.prepare(
      'UPDATE oauth_grants SET refresh_hash = ?, code_hash = NULL, code_challenge = NULL WHERE id = ?',
    ).bind(await sha256(refresh), grantId),
    c.env.DB.prepare(
      'INSERT INTO oauth_tokens (token_hash, grant_id, expires_at) VALUES (?, ?, ?)',
    ).bind(
      await sha256(access),
      grantId,
      new Date(Date.now() + ACCESS_TTL_SEC * 1000).toISOString(),
    ),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SEC,
    refresh_token: refresh,
    scope,
  });
}

const REDIRECT_URI = (u: unknown) => {
  if (typeof u !== 'string') return false;
  try {
    const { protocol, hostname } = new URL(u);
    return (
      protocol === 'https:' ||
      (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) ||
      // Desktop apps register their own scheme, e.g. cursor://
      !['http:', 'javascript:', 'data:', 'file:'].includes(protocol)
    );
  } catch {
    return false;
  }
};

const protectedResource = (c: Ctx) =>
  c.json({
    resource: `${origin(c)}/mcp`,
    authorization_servers: [origin(c)],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
  });

/** Public: discovery, registration and the token endpoint. Browser-based clients need CORS. */
export const oauthPublic = new Hono<AppEnv>()
  .use('/.well-known/*', cors())
  .use('/oauth/register', cors())
  .use('/oauth/token', cors())
  .get('/.well-known/oauth-protected-resource', protectedResource)
  .get('/.well-known/oauth-protected-resource/mcp', protectedResource)
  .get('/.well-known/oauth-authorization-server', (c) => {
    const base = origin(c);
    return c.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: SCOPES,
      authorization_response_iss_parameter_supported: true,
    });
  })
  .post('/oauth/register', async (c) => {
    const input = (await c.req.json().catch(() => null)) as {
      client_name?: unknown;
      redirect_uris?: unknown;
    } | null;
    const uris = input?.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(REDIRECT_URI))
      return c.json(
        {
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be 1–10 https, loopback or app-scheme URLs',
        },
        400,
      );
    const name =
      typeof input?.client_name === 'string' && input.client_name.trim()
        ? input.client_name.trim().slice(0, 80)
        : 'MCP client';
    const id = newId();
    await c.env.DB.prepare(
      'INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(id, name, JSON.stringify(uris), now())
      .run();
    return c.json(
      {
        client_id: id,
        client_name: name,
        redirect_uris: uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
      201,
    );
  })
  .post('/oauth/token', async (c) => {
    const form = (await c.req.parseBody()) as Record<string, string | undefined>;
    const db = c.env.DB;
    if (form.grant_type === 'authorization_code') {
      const grant = await db
        .prepare(
          `SELECT id, client_id, scope, redirect_uri, code_challenge, code_expires_at
             FROM oauth_grants WHERE code_hash = ?`,
        )
        .bind(await sha256(form.code ?? ''))
        .first<{
          id: string;
          client_id: string;
          scope: Scope;
          redirect_uri: string;
          code_challenge: string;
          code_expires_at: string;
        }>();
      if (
        !grant ||
        grant.client_id !== form.client_id ||
        (form.redirect_uri !== undefined && grant.redirect_uri !== form.redirect_uri) ||
        grant.code_expires_at < now() ||
        !form.code_verifier ||
        (await s256(form.code_verifier)) !== grant.code_challenge
      )
        return tokenError(c, 'invalid_grant', 'The code is invalid, expired or already used');
      return issueTokens(c, grant.id, grant.scope);
    }
    if (form.grant_type === 'refresh_token') {
      const grant = await db
        .prepare('SELECT id, client_id, scope FROM oauth_grants WHERE refresh_hash = ?')
        .bind(await sha256(form.refresh_token ?? ''))
        .first<{ id: string; client_id: string; scope: Scope }>();
      if (!grant || grant.client_id !== form.client_id)
        return tokenError(c, 'invalid_grant', 'The refresh token is invalid or was revoked');
      return issueTokens(c, grant.id, grant.scope);
    }
    return tokenError(c, 'unsupported_grant_type');
  });

/**
 * /oauth/authorize sits behind Cloudflare Access with the dashboard, so only the owner reaches it.
 * GET checks the request and opens the consent page; the page posts the decision back here.
 */
export const oauthAuthorize = new Hono<AppEnv>()
  .use(requireOwner)
  .get('/', async (c) => {
    const params = await authorizeParams(c);
    if (params instanceof Response) return params;
    return c.redirect(`/app/consent?${new URL(c.req.url).searchParams}`, 302);
  })
  .post('/', async (c) => {
    // The form posts from /app/consent; a cross-site form must not approve on the owner's behalf.
    if (c.req.header('origin') !== origin(c))
      fail(403, 'invalid_origin', 'Approve from the sendmcp consent page');
    const params = await authorizeParams(c);
    if (params instanceof Response) return params;
    const form = await c.req.formData();
    if (form.get('decision') !== 'approve')
      return back(c, params, {
        error: 'access_denied',
        error_description: 'The owner denied access',
      });
    const scope: Scope = form.get('scope') === 'read' ? 'read' : 'full';
    let projects: string[] | null = null;
    if (form.get('all_projects') !== 'on') {
      const picked = form.getAll('project').map(String);
      const { results } = await c.env.DB.prepare('SELECT id FROM projects').all<{ id: string }>();
      projects = picked.filter((id) => results.some((p) => p.id === id));
      if (!projects.length) fail(422, 'validation_error', 'Pick at least one project');
    }
    const code = random();
    const at = now();
    await c.env.DB.batch([
      // Codes nobody redeemed leave grants behind; drop the stale ones.
      c.env.DB.prepare(
        'DELETE FROM oauth_grants WHERE refresh_hash IS NULL AND code_expires_at < ?',
      ).bind(at),
      c.env.DB.prepare(
        `INSERT INTO oauth_grants (id, client_id, scope, projects, redirect_uri, code_hash,
           code_challenge, code_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        newId(),
        params.client.id,
        scope,
        projects && JSON.stringify(projects),
        params.redirectUri,
        await sha256(code),
        params.challenge,
        new Date(Date.now() + CODE_TTL_MS).toISOString(),
        at,
      ),
    ]);
    return back(c, params, { code });
  });

interface GrantRow {
  id: string;
  client: string;
  scope: Scope;
  created_at: string;
  calls: number;
  last_call_at: string | null;
}

/** Dashboard: /api/consent and /api/agents, behind the owner check. */
export const dashboardAgents = new Hono<AppEnv>()
  .get('/consent', async (c) => {
    const params = await authorizeParams(c);
    if (params instanceof Response) fail(400, 'invalid_request', 'Invalid authorization request');
    const { results } = await c.env.DB.prepare('SELECT id, name FROM projects ORDER BY name').all<{
      id: string;
      name: string;
    }>();
    const body: ConsentRequest = {
      client: params.client.name,
      redirectHost: new URL(params.redirectUri).host || params.redirectUri,
      projects: results,
    };
    return c.json(body);
  })
  .get('/agents', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT g.id, c.name AS client, g.scope, g.created_at, g.calls, g.last_call_at
         FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
        WHERE g.refresh_hash IS NOT NULL ORDER BY COALESCE(g.last_call_at, g.created_at) DESC`,
    ).all<GrantRow>();
    return c.json(
      results.map(
        (g): Agent => ({
          id: g.id,
          client: g.client,
          name: g.client,
          scope: g.scope,
          grantedAt: g.created_at,
          calls: g.calls,
          lastCallAt: g.last_call_at,
        }),
      ),
    );
  })
  .get('/agents/calls', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT t.id, t.grant_id, c.name AS client, t.tool, t.args, t.result, t.ok, t.at
         FROM tool_calls t JOIN oauth_grants g ON g.id = t.grant_id
         JOIN oauth_clients c ON c.id = g.client_id ORDER BY t.id DESC LIMIT 100`,
    ).all<{
      id: number;
      grant_id: string;
      client: string;
      tool: string;
      args: string;
      result: string;
      ok: number;
      at: string;
    }>();
    return c.json(
      results.map(
        (t): ToolCall => ({
          id: String(t.id),
          agentId: t.grant_id,
          client: t.client,
          tool: t.tool,
          args: t.args,
          result: t.result,
          ok: t.ok === 1,
          at: t.at,
        }),
      ),
    );
  })
  .delete('/agents/:id', async (c) => {
    // Cascades to its access tokens: the next MCP call gets 401.
    const res = await c.env.DB.prepare('DELETE FROM oauth_grants WHERE id = ?')
      .bind(c.req.param('id'))
      .run();
    if (!res.meta.changes) notFound('Agent');
    return c.body(null, 204);
  });
