import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { asOwner, json, newKey, withKey } from './helpers';

const seedDomain = async (name: string) => {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')",
    ),
    env.DB.prepare("INSERT INTO domains (name, project_id, created_at) VALUES (?, 'p1', '')").bind(
      name,
    ),
  ]);
};

describe('dashboard /api/keys', () => {
  it('returns the token once and stores only its hash', async () => {
    const res = await asOwner(
      '/api/keys',
      json('POST', { name: 'ci', permission: 'full', domain: null }),
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string; token: string; prefix: string };
    expect(created.token).toMatch(/^re_[0-9a-f]{40}$/);
    expect(created.prefix).toBe(created.token.slice(0, 12));
    const list = await (await asOwner('/api/keys')).json();
    expect(JSON.stringify(list)).not.toContain(created.token);
    const row = await env.DB.prepare('SELECT token_hash FROM api_keys WHERE id = ?')
      .bind(created.id)
      .first<{ token_hash: string }>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('marks test keys in the token', async () => {
    expect(await newKey('test')).toMatch(/^re_test_[0-9a-f]{40}$/);
  });

  it.each([
    ['a full key limited to a domain', { name: 'x', permission: 'full', domain: 'a.com' }],
    [
      'a sending key for an unknown domain',
      { name: 'x', permission: 'sending', domain: 'nope.com' },
    ],
    ['an unknown permission', { name: 'x', permission: 'admin' }],
    ['an empty name', { name: ' ', permission: 'full' }],
  ])('rejects %s', async (_, input) => {
    const res = await asOwner('/api/keys', json('POST', input));
    expect(res.status).toBe(422);
  });

  it('revokes a key at once', async () => {
    const token = await newKey('full');
    const [key] = (await (await asOwner('/api/keys')).json()) as { id: string }[];
    expect((await asOwner(`/api/keys/${key?.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await withKey(token, '/api-keys')).status).toBe(403);
    expect((await asOwner(`/api/keys/${key?.id}`, { method: 'DELETE' })).status).toBe(404);
  });
});

describe('public /api-keys', () => {
  it.each([
    ['no key', undefined, 401, 'missing_api_key'],
    ['an unknown key', 're_0000', 403, 'invalid_api_key'],
  ])('answers %s like Resend', async (_, token, status, name) => {
    const res = token ? await withKey(token, '/api-keys') : await asOwner('/api-keys');
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ statusCode: status, name, message: expect.any(String) });
  });

  it('keeps sending keys out of key management', async () => {
    await seedDomain('send.example');
    const res = await withKey(await newKey('sending', 'send.example'), '/api-keys');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ name: 'restricted_api_key' });
  });

  it('creates, lists and deletes keys with Resend shapes', async () => {
    const admin = await newKey('full');
    const res = await withKey(
      admin,
      '/api-keys',
      json('POST', { name: 'deploy', permission: 'full_access' }),
    );
    expect(res.status).toBe(201);
    const { id, token } = (await res.json()) as { id: string; token: string };
    expect(token).toMatch(/^re_/);

    const list = (await (await withKey(admin, '/api-keys')).json()) as {
      object: string;
      data: { id: string }[];
    };
    expect(list.object).toBe('list');
    expect(list.data.map((k) => k.id)).toContain(id);

    const del = await withKey(admin, `/api-keys/${id}`, { method: 'DELETE' });
    expect(await del.json()).toEqual({ object: 'api_key', id, deleted: true });
  });

  it('rejects an unknown Resend permission', async () => {
    const res = await withKey(
      await newKey('full'),
      '/api-keys',
      json('POST', { name: 'x', permission: 'root' }),
    );
    expect(res.status).toBe(422);
  });
});
