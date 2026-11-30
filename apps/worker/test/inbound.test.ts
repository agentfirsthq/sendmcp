import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { receiveEmail } from '../src/inbound/receive';
import { asOwner, json, newKey, withKey } from './helpers';

const RAW = [
  'From: Ann <ann@example.com>',
  'To: test@in.shop.dev',
  'Subject: Hi there',
  'Message-ID: <m1@example.com>',
  'Content-Type: text/plain',
  '',
  'Hello inbox',
].join('\r\n');

/** A message as Email Routing hands it to email(). */
function incoming(to: string, raw = RAW) {
  const rejected: string[] = [];
  const message = {
    from: 'ann@example.com',
    to,
    raw: new Response(raw).body,
    rawSize: raw.length,
    headers: new Headers(),
    setReject: (reason: string) => rejected.push(reason),
  } as unknown as ForwardableEmailMessage;
  return { message, rejected };
}

/** Fakes the zone z1: its MX records and routing rules, and records every call. */
function fakeRouting(mx: { type: string; content: string }[] = [], rules: unknown[] = []) {
  const real = globalThis.fetch;
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== 'api.cloudflare.com') return real(input, init);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname.replace('/client/v4/zones/z1', '')}`);
    const ok = (result: unknown) => Promise.resolve(Response.json({ success: true, result }));
    if (url.pathname.endsWith('/dns_records')) return ok(mx);
    if (url.pathname.endsWith('/email/routing/rules') && method === 'POST') return ok({ id: 'r1' });
    if (url.pathname.endsWith('/email/routing/rules')) return ok(rules);
    return ok(null);
  });
  return calls;
}

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, zone_id, created_at) VALUES ('shop.dev', 'p1', 'verified', 'z1', '')",
    ),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, zone_id, created_at) VALUES ('taken.dev', 'p1', 'verified', 'z1', '')",
    ),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, zone_id, created_at) VALUES ('reset.dev', 'p1', 'verified', 'z1', '')",
    ),
  ]);
});

afterEach(() => vi.restoreAllMocks());

describe('turning inbound on', () => {
  it('routes in.<domain> to this Worker and creates test@', async () => {
    const calls = fakeRouting();
    const res = await asOwner('/api/domains/shop.dev', json('PATCH', { inbound: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      inbound: 'in.shop.dev',
      inboundEnabled: true,
      inboundAddresses: ['test@in.shop.dev'],
    });
    expect(calls).toContain('POST /email/routing/dns');
    expect(calls).toContain('POST /email/routing/rules');
    // Never the apex: no DNS writes.
    expect(calls.filter((c) => c.includes('dns_records') && !c.startsWith('GET'))).toEqual([]);
  });

  it('adopts the rule a reset database left behind instead of creating a duplicate', async () => {
    const calls = fakeRouting(
      [],
      [
        {
          id: 'old',
          matchers: [{ type: 'literal', field: 'to', value: 'test@in.reset.dev' }],
          actions: [{ type: 'worker', value: ['sendmcp'] }],
        },
      ],
    );
    const res = await asOwner('/api/domains/reset.dev', json('PATCH', { inbound: true }));
    expect(res.status).toBe(200);
    expect(calls).not.toContain('POST /email/routing/rules');
    const row = await env.DB.prepare('SELECT rule_id FROM inbound_addresses WHERE address = ?')
      .bind('test@in.reset.dev')
      .first<{ rule_id: string }>();
    expect(row?.rule_id).toBe('old');
  });

  it('refuses a subdomain whose mail already goes elsewhere', async () => {
    fakeRouting([{ type: 'MX', content: 'mx.other-host.com' }]);
    const res = await asOwner('/api/domains/taken.dev', json('PATCH', { inbound: true }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { name: string }).name).toBe('inbound_conflict');
  });
});

describe('send a test', () => {
  it('mails test@ from the domain itself, and refuses while inbound is off', async () => {
    const res = await asOwner('/api/domains/shop.dev/inbound/test', json('POST', {}));
    expect(res.status).toBe(201);
    const { id, to } = (await res.json()) as { id: string; to: string };
    expect(to).toBe('test@in.shop.dev');
    const email = (await (await asOwner(`/api/emails/${id}`)).json()) as { from: string };
    expect(email.from).toBe('sendmcp <test@shop.dev>');

    const off = await asOwner('/api/domains/taken.dev/inbound/test', json('POST', {}));
    expect(off.status).toBe(409);
  });
});

describe('receiving', () => {
  it('stores mail to a known address and bounces the rest', async () => {
    const unknown = incoming('nobody@in.shop.dev');
    await receiveEmail(unknown.message, env);
    expect(unknown.rejected).toEqual(['Address not found']);

    const hook = (await (
      await asOwner(
        '/api/webhooks',
        json('POST', {
          endpoint: 'https://hooks.example.com/in',
          events: ['email.received'],
          domain: 'shop.dev',
        }),
      )
    ).json()) as { id: string };
    const queued = vi.spyOn(env.EVENTS, 'sendBatch');
    const known = incoming('Test@in.shop.dev');
    await receiveEmail(known.message, env);
    expect(known.rejected).toEqual([]);
    expect(queued).toHaveBeenCalledOnce();
    const domain = (await (await asOwner('/api/domains/shop.dev')).json()) as {
      webhook: { id: string };
    };
    expect(domain.webhook).toEqual({
      id: hook.id,
      url: 'https://hooks.example.com/in',
      status: null,
    });

    const page = (await (await asOwner('/api/inbound?address=in.shop.dev')).json()) as {
      items: { id: string; from: string; subject: string }[];
    };
    expect(page.items).toHaveLength(1);
    const id = page.items[0]?.id as string;
    expect(page.items[0]).toMatchObject({ from: 'Ann <ann@example.com>', subject: 'Hi there' });

    const detail = (await (await asOwner(`/api/inbound/${id}`)).json()) as {
      webhook: { id: string } | null;
    };
    expect(detail.webhook?.id).toBe(hook.id);

    const raw = await asOwner(`/api/inbound/${id}/raw`);
    expect(raw.headers.get('content-disposition')).toContain('.eml');
    expect(await raw.text()).toBe(RAW);

    const full = await newKey('full');
    const got = (await (await withKey(full, `/emails/receiving/${id}`)).json()) as {
      text: string;
      headers: Record<string, string>;
    };
    expect(got.text.trim()).toBe('Hello inbox');
    expect(got.headers['message-id']).toBe('<m1@example.com>');
    expect((await withKey(await newKey('sending'), '/emails/receiving')).status).toBe(401);
  });
});
