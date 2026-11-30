// API keys. Tokens are 160-bit random, so a plain SHA-256 is enough to store
// them: there is nothing to brute-force. Every request reads D1, so a deleted key fails on the next one.
import { Hono } from 'hono';
import type { ApiKey, CreatedKey, KeyPermission } from '../../../web/src/lib/types';
import { type AppEnv, body, type Ctx, fail, type KeyAuth, newId, notFound, now } from '../lib/app';

const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export const sha256 = async (s: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

/** `re_` like Resend so SDKs that check the prefix accept it; test keys read `re_test_`. */
const newToken = (permission: KeyPermission) =>
  `re_${permission === 'test' ? 'test_' : ''}${hex(crypto.getRandomValues(new Uint8Array(20)))}`;

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  permission: KeyPermission;
  domain: string | null;
  uses: number;
  last_used_at: string | null;
  created_at: string;
}

const toApiKey = (r: KeyRow): ApiKey => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  permission: r.permission,
  domain: r.domain,
  uses: r.uses,
  lastUsedAt: r.last_used_at,
});

const PERMISSIONS: readonly KeyPermission[] = ['full', 'sending', 'test'];

async function listKeys(db: D1Database): Promise<KeyRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM api_keys ORDER BY created_at DESC')
    .all<KeyRow>();
  return results;
}

/** The only place a token exists in clear: the return value of this call. */
export async function createKey(
  db: D1Database,
  input: { name?: unknown; permission?: unknown; domain?: unknown },
): Promise<CreatedKey & { createdAt: string }> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) fail(422, 'validation_error', 'name must be 1–100 characters');
  const permission = input.permission as KeyPermission;
  if (!PERMISSIONS.includes(permission))
    fail(422, 'validation_error', `permission must be one of ${PERMISSIONS.join(', ')}`);
  const domain = input.domain ?? null;
  if (domain !== null && typeof domain !== 'string')
    fail(422, 'validation_error', 'domain must be a string or null');
  if (domain !== null && permission === 'full')
    fail(422, 'validation_error', 'A full access key cannot be limited to a domain');
  if (
    domain !== null &&
    !(await db.prepare('SELECT 1 FROM domains WHERE name = ?').bind(domain).first())
  )
    fail(422, 'validation_error', `Domain ${domain} not found`);

  const token = newToken(permission);
  const row: KeyRow = {
    id: newId(),
    name,
    prefix: token.slice(0, 12),
    permission,
    domain,
    uses: 0,
    last_used_at: null,
    created_at: now(),
  };
  await db
    .prepare(
      'INSERT INTO api_keys (id, name, token_hash, prefix, permission, domain, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      row.id,
      row.name,
      await sha256(token),
      row.prefix,
      row.permission,
      row.domain,
      row.created_at,
    )
    .run();
  return { ...toApiKey(row), token, createdAt: row.created_at };
}

async function deleteKey(db: D1Database, id: string): Promise<void> {
  const { meta } = await db.prepare('DELETE FROM api_keys WHERE id = ?').bind(id).run();
  if (!meta.changes) notFound('API key');
}

/**
 * Public API auth, Resend's error names: no header → 401 missing_api_key, unknown or deleted
 * key → 403 invalid_api_key, a sending key on a full-access route → 401 restricted_api_key.
 */
export const requireKey =
  (need: 'full' | 'sending') => async (c: Ctx, next: () => Promise<void>) => {
    const token = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) fail(401, 'missing_api_key', 'Missing API key in the authorization header');
    const hash = await sha256(token);
    const key = await c.env.DB.prepare(
      'SELECT id, name, permission, domain FROM api_keys WHERE token_hash = ?',
    )
      .bind(hash)
      .first<KeyAuth>();
    if (!key) fail(403, 'invalid_api_key', 'API key is invalid');
    if (need === 'full' && key.permission !== 'full')
      fail(401, 'restricted_api_key', 'This API key is restricted to only send emails');
    c.executionCtx.waitUntil(
      c.env.DB.prepare('UPDATE api_keys SET uses = uses + 1, last_used_at = ? WHERE id = ?')
        .bind(now(), key.id)
        .run(),
    );
    c.set('key', key);
    await next();
  };

/** Dashboard: /api/keys, shapes from apps/web/src/lib/types.ts. */
export const dashboardKeys = new Hono<AppEnv>()
  .get('/', async (c) => c.json((await listKeys(c.env.DB)).map(toApiKey)))
  .post('/', async (c) => {
    const { createdAt: _, ...key } = await createKey(c.env.DB, await body(c));
    return c.json(key, 201);
  })
  .delete('/:id', async (c) => {
    await deleteKey(c.env.DB, c.req.param('id'));
    return c.body(null, 204);
  });

const RESEND_PERMISSION: Record<string, KeyPermission> = {
  full_access: 'full',
  sending_access: 'sending',
};

/** Public: Resend's /api-keys (create, list, delete), full-access keys only. */
export const publicKeys = new Hono<AppEnv>()
  .use(requireKey('full'))
  .post('/', async (c) => {
    const b = await body<{ name: string; permission: string; domain_id: string }>(c);
    const permission = RESEND_PERMISSION[b.permission ?? 'full_access'];
    if (!permission)
      fail(422, 'validation_error', 'permission must be full_access or sending_access');
    const key = await createKey(c.env.DB, {
      name: b.name,
      permission,
      domain: b.domain_id ?? null,
    });
    return c.json({ id: key.id, token: key.token }, 201);
  })
  .get('/', async (c) =>
    c.json({
      object: 'list',
      has_more: false,
      data: (await listKeys(c.env.DB)).map((k) => ({
        id: k.id,
        name: k.name,
        created_at: k.created_at,
        last_used_at: k.last_used_at,
      })),
    }),
  )
  .delete('/:id', async (c) => {
    const id = c.req.param('id');
    await deleteKey(c.env.DB, id);
    return c.json({ object: 'api_key', id, deleted: true });
  });
