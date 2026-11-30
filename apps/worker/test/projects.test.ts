import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { asOwner, json, newKey, withKey } from './helpers';

let seedId = 0;

/** Inserts a project (and its domains) straight into D1, bypassing the public API. */
async function seed(name: string, domains: string[] = []): Promise<string> {
  const id = `seed-${++seedId}`;
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO projects (id, name, paused, daily_limit, created_at) VALUES (?, ?, 0, NULL, ?)',
    ).bind(id, name, at),
    ...domains.map((domain) =>
      env.DB.prepare(
        "INSERT INTO domains (name, project_id, status, created_at) VALUES (?, ?, 'pending', ?)",
      ).bind(domain, id, at),
    ),
  ]);
  return id;
}

/** Creates a project over the public API and returns its body. */
async function create(name: string, extra: Record<string, unknown> = {}) {
  const key = await newKey('full');
  const res = await withKey(key, '/projects', json('POST', { name, ...extra }));
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; name: string; domains: string[] };
}

it('creates a project with domains over the public API', async () => {
  const key = await newKey('full');
  const res = await withKey(
    key,
    '/projects',
    json('POST', { name: 'Acme', domains: ['Example.COM', 'mail.example.com'] }),
  );
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({
    object: 'project',
    id: expect.any(String),
    name: 'Acme',
    domains: ['example.com', 'mail.example.com'],
    paused: false,
    daily_limit: null,
    created_at: expect.any(String),
  });
});

it('rejects a duplicate project name with 409 project_exists', async () => {
  await create('Dupe');
  const res = await withKey(await newKey('full'), '/projects', json('POST', { name: 'Dupe' }));
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ name: 'project_exists' });
});

it('rejects a domain owned by another project with 409 domain_taken', async () => {
  await create('Domain Owner', { domains: ['taken.example.com'] });
  const res = await withKey(
    await newKey('full'),
    '/projects',
    json('POST', { name: 'Domain Thief', domains: ['taken.example.com'] }),
  );
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ name: 'domain_taken' });
});

it('rejects a malformed domain with 422 validation_error', async () => {
  const res = await withKey(
    await newKey('full'),
    '/projects',
    json('POST', { name: 'Bad Domain', domains: ['not a domain'] }),
  );
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ name: 'validation_error' });
});

it('rejects a non-positive daily_limit with 422 validation_error', async () => {
  const res = await withKey(
    await newKey('full'),
    '/projects',
    json('POST', { name: 'Bad Limit', daily_limit: 0 }),
  );
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ name: 'validation_error' });
});

it('lists projects in a Resend-style list', async () => {
  await create('Listed One');
  await create('Listed Two');
  const res = await withKey(await newKey('full'), '/projects');
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    object: string;
    has_more: boolean;
    data: { name: string; object: string }[];
  };
  expect(body.object).toBe('list');
  expect(body.has_more).toBe(false);
  expect(body.data.map((p) => p.name)).toEqual(
    expect.arrayContaining(['Listed One', 'Listed Two']),
  );
  expect(body.data.find((p) => p.name === 'Listed One')).toMatchObject({ object: 'project' });
});

it('gets a project by id', async () => {
  const created = await create('Get Me', { domains: ['get.example.com'], daily_limit: 42 });
  const res = await withKey(await newKey('full'), `/projects/${created.id}`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    object: 'project',
    id: created.id,
    name: 'Get Me',
    domains: ['get.example.com'],
    paused: false,
    daily_limit: 42,
    created_at: expect.any(String),
  });
});

it('returns 404 for an unknown project', async () => {
  const res = await withKey(await newKey('full'), '/projects/does-not-exist');
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ name: 'not_found' });
});

it('patches a project, replacing its domains', async () => {
  const created = await create('Patched', {
    domains: ['one.example.com', 'two.example.com'],
  });
  const res = await withKey(
    await newKey('full'),
    `/projects/${created.id}`,
    json('PATCH', {
      paused: true,
      daily_limit: 10,
      domains: ['two.example.com', 'three.example.com'],
    }),
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    object: 'project',
    id: created.id,
    name: 'Patched',
    domains: ['three.example.com', 'two.example.com'],
    paused: true,
    daily_limit: 10,
  });
  const { results } = await env.DB.prepare('SELECT name FROM domains WHERE project_id = ?')
    .bind(created.id)
    .all<{ name: string }>();
  expect(results.map((r) => r.name).sort()).toEqual(['three.example.com', 'two.example.com']);
});

it('deletes a project and its domains', async () => {
  const created = await create('Gone', { domains: ['gone.example.com'] });
  const res = await withKey(await newKey('full'), `/projects/${created.id}`, {
    method: 'DELETE',
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ object: 'project', id: created.id, deleted: true });
  const after = await withKey(await newKey('full'), `/projects/${created.id}`);
  expect(after.status).toBe(404);
  const { results } = await env.DB.prepare('SELECT name FROM domains WHERE project_id = ?')
    .bind(created.id)
    .all();
  expect(results).toEqual([]);
});

it('returns 401 missing_api_key without a key', async () => {
  const res = await withKey('', '/projects');
  expect(res.status).toBe(401);
  expect(await res.json()).toMatchObject({ name: 'missing_api_key' });
});

it('returns 401 restricted_api_key for a sending key', async () => {
  await seed('Sending Seed', ['sending.example.com']);
  const key = await newKey('sending', 'sending.example.com');
  const res = await withKey(key, '/projects');
  expect(res.status).toBe(401);
  expect(await res.json()).toMatchObject({ name: 'restricted_api_key' });
});

it('lists dashboard projects with domain and key count', async () => {
  const id = await seed('Dashboard Project', ['b.dash.example.com', 'a.dash.example.com']);
  await newKey('sending', 'a.dash.example.com');
  const res = await asOwner('/api/projects');
  expect(res.status).toBe(200);
  const list = (await res.json()) as Record<string, unknown>[];
  expect(list.find((p) => p.id === id)).toEqual({
    id,
    name: 'Dashboard Project',
    domain: 'a.dash.example.com',
    domains: ['a.dash.example.com', 'b.dash.example.com'],
    paused: false,
    dailyLimit: null,
    keys: 1,
    sent30d: 0,
  });
});

it('pauses a dashboard project', async () => {
  const id = await seed('Pause Me');
  const res = await asOwner(`/api/projects/${id}`, json('PATCH', { paused: true }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    id,
    name: 'Pause Me',
    domain: '',
    domains: [],
    paused: true,
    dailyLimit: null,
    keys: 0,
    sent30d: 0,
  });
});

it('rejects a non-boolean dashboard paused with 422', async () => {
  const id = await seed('Bad Body');
  const res = await asOwner(`/api/projects/${id}`, json('PATCH', { paused: 'yes' }));
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ name: 'validation_error' });
});

it('returns 404 when pausing an unknown dashboard project', async () => {
  const res = await asOwner('/api/projects/nope', json('PATCH', { paused: true }));
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ name: 'not_found' });
});

it('creates a dashboard project without a daily limit', async () => {
  const res = await asOwner('/api/projects', json('POST', { name: 'Fresh Dashboard' }));
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({
    id: expect.any(String),
    name: 'Fresh Dashboard',
    domain: '',
    domains: [],
    paused: false,
    dailyLimit: null,
    keys: 0,
    sent30d: 0,
  });
});

it('creates a dashboard project with a daily limit', async () => {
  const res = await asOwner(
    '/api/projects',
    json('POST', { name: 'Limited Dashboard', dailyLimit: 250 }),
  );
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ name: 'Limited Dashboard', dailyLimit: 250 });
});

it('rejects a duplicate dashboard project name with 409', async () => {
  await seed('Taken Dashboard');
  const res = await asOwner('/api/projects', json('POST', { name: 'Taken Dashboard' }));
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ name: 'project_exists' });
});

it('rejects an empty dashboard project name with 422', async () => {
  const res = await asOwner('/api/projects', json('POST', { name: '   ' }));
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ name: 'validation_error' });
});

it('rejects a non-positive or fractional dashboard daily limit with 422', async () => {
  for (const dailyLimit of [0, -1, 1.5]) {
    const res = await asOwner(
      '/api/projects',
      json('POST', { name: `Bad Limit ${dailyLimit}`, dailyLimit }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ name: 'validation_error' });
  }
});

it('renames a dashboard project', async () => {
  const id = await seed('Old Dashboard Name');
  const res = await asOwner(`/api/projects/${id}`, json('PATCH', { name: 'New Dashboard Name' }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    id,
    name: 'New Dashboard Name',
    domain: '',
    domains: [],
    paused: false,
    dailyLimit: null,
    keys: 0,
    sent30d: 0,
  });
});

it('rejects renaming a dashboard project to a taken name with 409', async () => {
  const id = await seed('Rename Me');
  await seed('Already Used');
  const res = await asOwner(`/api/projects/${id}`, json('PATCH', { name: 'Already Used' }));
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ name: 'project_exists' });
});

it('sets and clears a dashboard project daily limit', async () => {
  const id = await seed('Limit Me');
  const set = await asOwner(`/api/projects/${id}`, json('PATCH', { dailyLimit: 42 }));
  expect(set.status).toBe(200);
  expect(await set.json()).toMatchObject({ id, dailyLimit: 42 });
  const clear = await asOwner(`/api/projects/${id}`, json('PATCH', { dailyLimit: null }));
  expect(clear.status).toBe(200);
  expect(await clear.json()).toMatchObject({ id, dailyLimit: null });
});

it('rejects a non-positive dashboard daily limit on update with 422', async () => {
  const id = await seed('Bad Update Limit');
  const res = await asOwner(`/api/projects/${id}`, json('PATCH', { dailyLimit: 0 }));
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ name: 'validation_error' });
});

it('deletes a dashboard project without domains', async () => {
  const id = await seed('Delete Me');
  const res = await asOwner(`/api/projects/${id}`, { method: 'DELETE' });
  expect(res.status).toBe(204);
  const list = (await (await asOwner('/api/projects')).json()) as { id: string }[];
  expect(list.find((p) => p.id === id)).toBeUndefined();
});

it('refuses to delete a dashboard project that still has domains', async () => {
  const id = await seed('Has Domains', ['one.del.example.com', 'two.del.example.com']);
  const res = await asOwner(`/api/projects/${id}`, { method: 'DELETE' });
  expect(res.status).toBe(409);
  const body = (await res.json()) as { name: string; message: string };
  expect(body).toMatchObject({ name: 'project_has_domains' });
  expect(body.message).toContain('one.del.example.com');
  expect(body.message).toContain('two.del.example.com');
});

it('returns 404 when deleting an unknown dashboard project', async () => {
  const res = await asOwner('/api/projects/nope', { method: 'DELETE' });
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ name: 'not_found' });
});
