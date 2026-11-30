import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { json, newKey, withKey } from './helpers';

let full: string;

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare(
      `INSERT INTO domains (name, project_id, status, zone_id, zone_name, sending_tag, created_at)
       VALUES ('shop.dev', 'p1', 'verified', 'z1', 'shop.dev', 'tag1', '2026-11-01T00:00:00Z')`,
    ),
  ]);
  full = await newKey('full');
});

afterEach(() => vi.restoreAllMocks());

/** Cloudflare for the zone z1: the subdomain tag1, its records, and a subdomain that went off. */
function fakeCloudflare() {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== 'api.cloudflare.com') return real(input, init);
    const ok = (result: unknown) => Promise.resolve(Response.json({ success: true, result }));
    const sub = '/client/v4/zones/z1/email/sending/subdomains/tag1';
    if (url.pathname === `${sub}/dns`)
      return ok([
        {
          type: 'MX',
          name: 'cf-bounce.shop.dev',
          content: 'route1.mx.cloudflare.net',
          priority: 10,
        },
        { type: 'TXT', name: 'cf._domainkey.shop.dev', content: 'v=DKIM1; p=abc' },
      ]);
    if (url.pathname === sub) return ok(init?.method === 'DELETE' ? null : { enabled: false });
    return Promise.resolve(Response.json({ success: false, errors: [] }, { status: 404 }));
  });
}

const call = (path: string, init?: RequestInit) => withKey(full, `/domains${path}`, init);

describe("Resend's /domains", () => {
  it('lists and gets domains in Resend shape, with the name as id', async () => {
    fakeCloudflare();
    expect(await (await call('')).json()).toEqual({
      object: 'list',
      has_more: false,
      data: [
        {
          id: 'shop.dev',
          name: 'shop.dev',
          status: 'verified',
          created_at: '2026-11-01T00:00:00Z',
          region: 'global',
          capabilities: { sending: 'enabled', receiving: 'disabled' },
        },
      ],
    });
    expect(await (await call('/shop.dev')).json()).toMatchObject({
      object: 'domain',
      id: 'shop.dev',
      open_tracking: false,
      tls: 'opportunistic',
      records: [
        {
          record: 'SPF',
          type: 'MX',
          name: 'cf-bounce.shop.dev',
          value: 'route1.mx.cloudflare.net',
          priority: 10,
          ttl: 'Auto',
        },
        { record: 'DKIM', type: 'TXT', value: 'v=DKIM1; p=abc' },
      ],
    });
  });

  it('updates tracking, verifies and removes like Resend', async () => {
    fakeCloudflare();
    const patched = await call('/shop.dev', json('PATCH', { click_tracking: true }));
    expect(await patched.json()).toEqual({ object: 'domain', id: 'shop.dev' });
    expect(await (await call('/shop.dev')).json()).toMatchObject({ click_tracking: true });
    expect((await call('/shop.dev', json('PATCH', { tls: 'enforced' }))).status).toBe(422);

    expect(await (await call('/shop.dev/verify', { method: 'POST' })).json()).toEqual({
      object: 'domain',
      id: 'shop.dev',
    });
    // Cloudflare reported the subdomain disabled, so the re-check moved it back to pending.
    expect(await (await call('/shop.dev')).json()).toMatchObject({ status: 'pending' });

    expect(await (await call('/shop.dev', { method: 'DELETE' })).json()).toEqual({
      object: 'domain',
      id: 'shop.dev',
      deleted: true,
    });
    expect((await call('/shop.dev')).status).toBe(404);
  });

  it('passes errors through and refuses sending keys', async () => {
    const bad = await call('', json('POST', { name: 'not a domain' }));
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ statusCode: 422, name: 'validation_error' });
    const sending = await withKey(await newKey('test'), '/domains');
    expect(sending.status).toBe(401);
  });
});
