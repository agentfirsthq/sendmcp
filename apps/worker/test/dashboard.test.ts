import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOwner, json, newKey } from './helpers';

// Storage is shared by every test in this file, so each one starts from empty tables.
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM api_keys'),
    env.DB.prepare('DELETE FROM domains'),
    env.DB.prepare('DELETE FROM projects'),
  ]);
});

const seedProject = (id: string, name: string, paused = 0) =>
  env.DB.prepare('INSERT INTO projects (id, name, paused, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, name, paused, new Date().toISOString())
    .run();

const seedDomain = (name: string, projectId: string, status = 'verified') =>
  env.DB.prepare('INSERT INTO domains (name, project_id, status, created_at) VALUES (?, ?, ?, ?)')
    .bind(name, projectId, status, new Date().toISOString())
    .run();

/** A domain whose sending subdomain `tag1` lives in the zone `z1`. */
const seedZonedDomain = (name: string, projectId: string, status = 'verified') =>
  env.DB.prepare(
    'INSERT INTO domains (name, project_id, status, zone_id, zone_name, sending_tag, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(name, projectId, status, 'z1', 'shipfast.app', 'tag1', new Date().toISOString())
    .run();

interface FakeCloudflareOptions {
  dns?: unknown[];
  subdomain?: { enabled: boolean };
  suppressions?: unknown[];
  deleteSubdomainStatus?: number;
}

/**
 * Fakes Cloudflare for the seeded zone: `z1` holds the sending subdomain `tag1`, and `acc1` holds
 * the account suppressions. Anything else 404s, like the real API does for unknown paths.
 */
function fakeCloudflareApi(options: FakeCloudflareOptions = {}) {
  const real = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== 'api.cloudflare.com') return real(input, init);
    const method = init?.method ?? 'GET';
    calls.push({
      method,
      url: `${url.pathname}${url.search}`,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    const ok = (result: unknown) => Promise.resolve(Response.json({ success: true, result }));
    const subdomain = '/client/v4/zones/z1/email/sending/subdomains/tag1';
    const suppressions = '/client/v4/accounts/acc1/email/sending/suppressions';
    if (url.pathname === `${subdomain}/dns`) return ok(options.dns ?? []);
    if (url.pathname === subdomain && method === 'GET')
      return ok(options.subdomain ?? { enabled: true });
    if (url.pathname === subdomain && method === 'DELETE') {
      const status = options.deleteSubdomainStatus ?? 200;
      return Promise.resolve(
        status === 200
          ? Response.json({ success: true, result: null })
          : Response.json({ success: false, errors: [{ message: 'not found' }] }, { status }),
      );
    }
    if (url.pathname === suppressions && method === 'GET') return ok(options.suppressions ?? []);
    if (url.pathname === suppressions && method === 'POST') {
      const created = JSON.parse(String(init?.body)) as { email: string };
      return ok({
        id: 's2',
        email: created.email,
        reason: 'manual',
        scope: { type: 'account' },
        note: null,
        created_at: '2026-11-02T00:00:00Z',
      });
    }
    if (url.pathname === `${suppressions}/s1` && method === 'DELETE') return ok(null);
    return Promise.resolve(
      Response.json({ success: false, errors: [{ message: 'unexpected' }] }, { status: 404 }),
    );
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('counts', () => {
  it('counts the seeded domains and keys', async () => {
    await seedProject('p1', 'Shipfast');
    await seedDomain('mail.shipfast.app', 'p1');
    await seedDomain('shipfast.app', 'p1');
    await newKey('full');

    const res = await asOwner('/api/counts');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      emails30d: 0,
      inboundUnread: 0,
      domains: 2,
      suppressions: 0,
      keys: 1,
      agents: 0,
      webhooks: 0,
      templates: 0,
    });
  });
});

describe('quota', () => {
  it("reports Cloudflare's daily Email Sending quota", async () => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      String(input instanceof Request ? input.url : input).endsWith('/email/sending/limits')
        ? Promise.resolve(
            Response.json({ success: true, result: { quota: { unit: 'day', value: 200 } } }),
          )
        : real(input, init),
    );
    const res = await asOwner('/api/quota');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sentToday: 0, dailyLimit: 200 });
  });
});

describe('empty pages', () => {
  it.each(['/api/emails', '/api/inbound', '/api/logs'])('%s is an empty page', async (path) => {
    const res = await asOwner(path);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], total: 0 });
  });

  it.each([
    ['/api/emails/e1', 'Email'],
    ['/api/inbound/i1', 'Message'],
    ['/api/logs/l1', 'Log entry'],
  ])('%s is a 404', async (path, what) => {
    const res = await asOwner(path);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      statusCode: 404,
      name: 'not_found',
      message: `${what} not found`,
    });
  });

  it.each(['/api/agents', '/api/agents/calls'])('%s is empty', async (path) => {
    const res = await asOwner(path);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});

describe('domains', () => {
  it('lists domains with their project, ordered by name', async () => {
    await seedProject('p-list', 'Shipfast', 1);
    await seedDomain('beta.shipfast.app', 'p-list');
    await seedDomain('alpha.shipfast.app', 'p-list', 'pending');

    const res = await asOwner('/api/domains');
    expect(res.status).toBe(200);
    const domains = (await res.json()) as Array<Record<string, unknown>>;
    expect(domains.map((d) => d.name)).toEqual(['alpha.shipfast.app', 'beta.shipfast.app']);
    expect(domains[0]).toMatchObject({
      project: 'Shipfast',
      status: 'pending',
      inbound: null,
      sent30d: 0,
      bounceRate: null,
    });
    expect(typeof domains[0]?.createdAt).toBe('string');
  });

  it('details a domain', async () => {
    await seedProject('p1', 'Shipfast', 1);
    await seedDomain('mail.shipfast.app', 'p1');

    const res = await asOwner('/api/domains/mail.shipfast.app');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: 'mail.shipfast.app',
      project: 'Shipfast',
      status: 'verified',
      zone: 'shipfast.app',
      writtenBy: 'sendmcp',
      spamRate: null,
      records: [],
      events: [{ type: 'added', label: 'Domain added' }],
      inboundEnabled: false,
      webhook: null,
      openTracking: false,
      clickTracking: false,
      tls: 'opportunistic',
      projectPaused: true,
    });
  });

  it('404s an unknown domain', async () => {
    const res = await asOwner('/api/domains/nope.example.com');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ name: 'not_found', message: 'Domain not found' });
  });
});

describe('add domain', () => {
  /** Fakes the Cloudflare API: `zones` are the account's zone names. */
  function fakeCloudflare(zones: string[]) {
    const real = globalThis.fetch;
    const calls: string[] = [];
    const subscriptions: { name: string; source: { type: string; domain: string } }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.hostname !== 'api.cloudflare.com') return real(input, init);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url.pathname}`);
      const ok = (result: unknown) => Promise.resolve(Response.json({ success: true, result }));
      if (url.pathname.endsWith('/queues'))
        return ok([{ queue_id: 'q1', queue_name: 'sendmcp-events' }]);
      if (url.pathname.endsWith('/event_subscriptions/subscriptions')) {
        if (method === 'POST') subscriptions.push(JSON.parse(String(init?.body)));
        return ok(method === 'POST' ? {} : subscriptions);
      }
      if (url.pathname.endsWith('/zones') && !url.searchParams.has('name'))
        return ok(url.searchParams.get('page') === '1' ? zones.map((name) => ({ name })) : []);
      if (url.pathname.endsWith('/zones')) {
        const name = url.searchParams.get('name');
        return ok(zones.includes(name ?? '') ? [{ id: `z-${name}`, name }] : []);
      }
      if (url.pathname.endsWith('/email/sending/subdomains') && method === 'POST')
        return ok({ tag: 'tag1', name: JSON.parse(String(init?.body)).name, enabled: true });
      if (url.pathname.endsWith('/subdomains/tag1/dns'))
        return ok([
          {
            type: 'MX',
            name: 'cf-bounce.mail.shipfast.app',
            content: 'route1.mx.cloudflare.net',
            priority: 10,
          },
          {
            type: 'TXT',
            name: 'cf-bounce.mail.shipfast.app',
            content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"',
          },
          {
            type: 'TXT',
            name: 'cf-bounce._domainkey.mail.shipfast.app',
            content: 'v=DKIM1; p=abc',
          },
        ]);
      return Promise.resolve(
        Response.json({ success: false, errors: [{ message: 'unexpected' }] }, { status: 404 }),
      );
    });
    return calls;
  }

  it('enables sending in the parent zone and returns the records', async () => {
    const calls = fakeCloudflare(['shipfast.app']);
    const res = await asOwner('/api/domains', json('POST', { name: ' Mail.Shipfast.app ' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      name: 'mail.shipfast.app',
      project: 'mail.shipfast.app',
      status: 'verified',
      zone: 'shipfast.app',
      writtenBy: 'Cloudflare Email Service',
      records: [
        { label: 'Return path MX', type: 'MX', content: '10 route1.mx.cloudflare.net' },
        { label: 'SPF', type: 'TXT' },
        { label: 'DKIM', type: 'TXT', name: 'cf-bounce._domainkey.mail.shipfast.app' },
      ],
    });
    expect(calls).toContain('POST /client/v4/zones/z-shipfast.app/email/sending/subdomains');
    const list = await (await asOwner('/api/domains')).json();
    expect(list).toMatchObject([{ name: 'mail.shipfast.app' }]);
  });

  it('subscribes the queue to delivery events once', async () => {
    const calls = fakeCloudflare(['shipfast.app']);
    await asOwner('/api/domains', json('POST', { name: 'shipfast.app' }));
    await asOwner('/api/domains/shipfast.app/verify', { method: 'POST' });
    const posts = calls.filter((c) => c.startsWith('POST') && c.endsWith('/subscriptions'));
    expect(posts).toHaveLength(1);
  });

  it('lists the account zones for the picker', async () => {
    fakeCloudflare(['tinylog.dev', 'shipfast.app']);
    const res = await asOwner('/api/zones');
    expect(await res.json()).toEqual(['shipfast.app', 'tinylog.dev']);
  });

  it('refuses a domain whose zone is not in the account', async () => {
    fakeCloudflare([]);
    const res = await asOwner('/api/domains', json('POST', { name: 'notes.cafe' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ name: 'zone_not_found' });
  });

  it('refuses a duplicate and a non-domain', async () => {
    await seedProject('p1', 'Shipfast');
    await seedDomain('shipfast.app', 'p1');
    expect((await asOwner('/api/domains', json('POST', { name: 'shipfast.app' }))).status).toBe(
      409,
    );
    expect((await asOwner('/api/domains', json('POST', { name: 'not a domain' }))).status).toBe(
      422,
    );
  });
});

describe('move domain', () => {
  it('moves a domain to another project', async () => {
    await seedProject('p1', 'Shipfast');
    await seedProject('p2', 'Acme');
    await seedDomain('mail.shipfast.app', 'p1');

    const res = await asOwner('/api/domains/mail.shipfast.app', json('PATCH', { projectId: 'p2' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: 'mail.shipfast.app',
      projectId: 'p2',
      project: 'Acme',
    });
    const detail = await asOwner('/api/domains/mail.shipfast.app');
    expect(await detail.json()).toMatchObject({ projectId: 'p2', project: 'Acme' });
  });

  it('requires a projectId', async () => {
    await seedProject('p1', 'Shipfast');
    await seedDomain('mail.shipfast.app', 'p1');

    const res = await asOwner('/api/domains/mail.shipfast.app', json('PATCH', {}));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ name: 'validation_error' });
  });

  it('404s an unknown project', async () => {
    await seedProject('p1', 'Shipfast');
    await seedDomain('mail.shipfast.app', 'p1');

    const res = await asOwner(
      '/api/domains/mail.shipfast.app',
      json('PATCH', { projectId: 'nope' }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ name: 'not_found', message: 'Project not found' });
  });

  it('404s an unknown domain', async () => {
    await seedProject('p1', 'Shipfast');

    const res = await asOwner('/api/domains/nope.example.com', json('PATCH', { projectId: 'p1' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ name: 'not_found', message: 'Domain not found' });
  });
});

describe('re-check domain', () => {
  it('marks the domain pending while Cloudflare still reports it disabled', async () => {
    await seedProject('p1', 'Shipfast');
    await seedZonedDomain('mail.shipfast.app', 'p1', 'verified');
    const calls = fakeCloudflareApi({ subdomain: { enabled: false } });

    const res = await asOwner('/api/domains/mail.shipfast.app/verify', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: 'mail.shipfast.app', status: 'pending' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain(
      'GET /client/v4/zones/z1/email/sending/subdomains/tag1',
    );
    const detail = await asOwner('/api/domains/mail.shipfast.app');
    expect(await detail.json()).toMatchObject({ status: 'pending' });
  });

  it('marks the domain verified once Cloudflare reports it enabled', async () => {
    await seedProject('p1', 'Shipfast');
    await seedZonedDomain('mail.shipfast.app', 'p1', 'pending');
    fakeCloudflareApi({ subdomain: { enabled: true } });

    const res = await asOwner('/api/domains/mail.shipfast.app/verify', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: 'mail.shipfast.app', status: 'verified' });
    const detail = await asOwner('/api/domains/mail.shipfast.app');
    expect(await detail.json()).toMatchObject({ status: 'verified' });
  });

  it('leaves a domain without a zone alone and skips Cloudflare', async () => {
    await seedProject('p1', 'Shipfast');
    await seedDomain('shipfast.app', 'p1', 'pending');
    const calls = fakeCloudflareApi();

    const res = await asOwner('/api/domains/shipfast.app/verify', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: 'shipfast.app', status: 'pending' });
    expect(calls).toEqual([]);
  });
});

describe('delete domain', () => {
  it('removes the domain, its keys and the Cloudflare subdomain', async () => {
    await seedProject('p1', 'Shipfast');
    await seedZonedDomain('mail.shipfast.app', 'p1');
    await newKey('sending', 'mail.shipfast.app');
    const calls = fakeCloudflareApi();

    const res = await asOwner('/api/domains/mail.shipfast.app', { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain(
      'DELETE /client/v4/zones/z1/email/sending/subdomains/tag1',
    );
    expect((await asOwner('/api/domains/mail.shipfast.app')).status).toBe(404);
    const keys = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys').first<{ n: number }>();
    expect(keys?.n).toBe(0);
  });

  it('still deletes when Cloudflare no longer has the subdomain', async () => {
    await seedProject('p1', 'Shipfast');
    await seedZonedDomain('mail.shipfast.app', 'p1');
    fakeCloudflareApi({ deleteSubdomainStatus: 404 });

    const res = await asOwner('/api/domains/mail.shipfast.app', { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect((await asOwner('/api/domains/mail.shipfast.app')).status).toBe(404);
  });
});

describe('suppressions', () => {
  const rows = [
    {
      id: 's1',
      email: 'a@x.com',
      reason: 'hard_bounce',
      scope: { type: 'account' },
      note: null,
      created_at: '2026-11-01T00:00:00Z',
    },
    {
      id: 's2',
      email: 'b@x.com',
      reason: 'manual',
      scope: { type: 'sending_domain', value: 'mail.shipfast.app' },
      note: null,
      created_at: '2026-11-01T00:00:00Z',
    },
  ];

  it('lists the account suppressions from Cloudflare', async () => {
    const calls = fakeCloudflareApi({ suppressions: rows });

    const res = await asOwner('/api/suppressions');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      items: [
        { id: 's1', email: 'a@x.com', origin: 'bounce' },
        { id: 's2', email: 'b@x.com', origin: 'manual' },
      ],
      total: 2,
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain(
      'GET /client/v4/accounts/acc1/email/sending/suppressions?per_page=50&page=1',
    );
  });

  it('filters by origin', async () => {
    fakeCloudflareApi({ suppressions: rows });

    const bounced = await asOwner('/api/suppressions?origin=bounce');
    expect(await bounced.json()).toMatchObject({ items: [{ id: 's1' }] });
    const manual = await asOwner('/api/suppressions?origin=manual');
    expect(await manual.json()).toMatchObject({ items: [{ id: 's2' }] });
  });

  it('adds a suppression through Cloudflare', async () => {
    const calls = fakeCloudflareApi();

    const res = await asOwner('/api/suppressions', json('POST', { email: ' A@X.com ' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ email: 'a@x.com', origin: 'manual' });
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/client/v4/accounts/acc1/email/sending/suppressions',
      body: { email: 'a@x.com', reason: 'manual', scope: { type: 'account' } },
    });
  });

  it('refuses an invalid email without calling Cloudflare', async () => {
    const calls = fakeCloudflareApi();

    const res = await asOwner('/api/suppressions', json('POST', { email: 'nope' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ name: 'validation_error' });
    expect(calls).toEqual([]);
  });

  it('removes a suppression through Cloudflare', async () => {
    const calls = fakeCloudflareApi();

    const res = await asOwner('/api/suppressions/s1', { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain(
      'DELETE /client/v4/accounts/acc1/email/sending/suppressions/s1',
    );
  });
});
