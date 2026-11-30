import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deliverWebhook, sign } from '../src/webhooks/emit';
import { asOwner, json, newKey, withKey } from './helpers';

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('shop.dev', 'p1', 'verified', '')",
    ),
  ]);
});

afterEach(() => vi.restoreAllMocks());

describe('signing', () => {
  it('matches the Svix reference vector', async () => {
    // From Svix's "verifying payloads manually" docs. The public test secret is split so secret
    // scanners do not flag it.
    expect(
      await sign(
        `whsec_${'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'}`,
        'msg_p5jXN8AQM9LWM0D4loKWxJek',
        1614265330,
        '{"test": 2432232314}',
      ),
    ).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });
});

describe('public /webhooks', () => {
  it('creates, reads, updates and deletes like Resend', async () => {
    const full = await newKey('full');
    const created = await withKey(
      full,
      '/webhooks',
      json('POST', { endpoint: 'https://hooks.example.com/in', events: ['email.sent'] }),
    );
    expect(created.status).toBe(201);
    const { id, signing_secret } = (await created.json()) as { id: string; signing_secret: string };
    expect(signing_secret).toMatch(/^whsec_/);

    const got = await (await withKey(full, `/webhooks/${id}`)).json();
    expect(got).toMatchObject({ object: 'webhook', status: 'enabled', events: ['email.sent'] });

    await withKey(full, `/webhooks/${id}`, json('PATCH', { status: 'disabled' }));
    const list = (await (await withKey(full, '/webhooks')).json()) as {
      data: { status: string }[];
    };
    expect(list.data[0]?.status).toBe('disabled');

    const bad = await withKey(
      full,
      '/webhooks',
      json('POST', { endpoint: 'http://x', events: [] }),
    );
    expect(bad.status).toBe(422);
    expect((await withKey(await newKey('sending'), '/webhooks')).status).toBe(401);

    const del = await withKey(full, `/webhooks/${id}`, { method: 'DELETE' });
    expect(await del.json()).toEqual({ object: 'webhook', id, deleted: true });
  });
});

describe('delivery', () => {
  it('queues a signed Resend payload per event and logs the response', async () => {
    const hook = (await (
      await asOwner(
        '/api/webhooks',
        json('POST', {
          endpoint: 'https://hooks.example.com/in',
          events: ['email.delivered'],
          domain: 'shop.dev',
        }),
      )
    ).json()) as { id: string; secret: string };
    const queued = vi.spyOn(env.EVENTS, 'sendBatch');

    // A test key delivers at once, so email.delivered fires inside the request.
    const sent = await withKey(
      await newKey('test'),
      '/emails',
      json('POST', {
        from: 'a@shop.dev',
        to: 'b@example.com',
        subject: 'Hi',
        text: 'x',
        tags: [{ name: 'plan', value: 'pro' }],
      }),
    );
    const { id: emailId } = (await sent.json()) as { id: string };
    const [first] = [...(queued.mock.calls[0]?.[0] ?? [])];
    const msg = first?.body as { kind: string; id: string };
    expect(msg.kind).toBe('webhook');

    const posted: Request[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      posted.push(new Request(input, init));
      return new Response('ok');
    });
    expect(await deliverWebhook(env, msg.id, 1)).toBeNull();

    const req = posted[0] as Request;
    const body = await req.text();
    expect(JSON.parse(body)).toMatchObject({
      type: 'email.delivered',
      data: { email_id: emailId, to: ['b@example.com'], tags: { plan: 'pro' } },
    });
    const ts = Number(req.headers.get('svix-timestamp'));
    expect(req.headers.get('svix-id')).toBe(msg.id);
    expect(req.headers.get('svix-signature')).toBe(await sign(hook.secret, msg.id, ts, body));

    const detail = (await (await asOwner(`/api/webhooks/${hook.id}`)).json()) as {
      deliveries: { status: string; responseStatus: number; subjectId: string }[];
    };
    expect(detail.deliveries[0]).toMatchObject({
      status: 'delivered',
      responseStatus: 200,
      subjectId: emailId,
    });
  });

  it('retries a failing endpoint with backoff, then gives up', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('down', { status: 503 }));
    const hook = (await (
      await asOwner(
        '/api/webhooks',
        json('POST', { endpoint: 'https://hooks.example.com/x', events: ['domain.updated'] }),
      )
    ).json()) as { id: string };
    await env.DB.prepare(
      `INSERT INTO webhook_deliveries (id, webhook_id, event, payload, created_at, updated_at)
       VALUES ('msg_1', ?, 'domain.updated', '{}', '', '')`,
    )
      .bind(hook.id)
      .run();
    expect(await deliverWebhook(env, 'msg_1', 1)).toBe(5);
    expect(await deliverWebhook(env, 'msg_1', 6)).toBeNull();
    const row = await env.DB.prepare(
      "SELECT status, attempts FROM webhook_deliveries WHERE id = 'msg_1'",
    ).first();
    expect(row).toEqual({ status: 'failed', attempts: 2 });
  });
});
