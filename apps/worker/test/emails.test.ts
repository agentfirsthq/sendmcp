import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applySendingEvent, deliver } from '../src/emails/delivery';
import { releaseDue } from '../src/emails/schedule';
import { asOwner, json, newKey, withKey } from './helpers';

const send = (token: string, data: unknown, headers: Record<string, string> = {}) =>
  withKey(token, '/emails', {
    ...json('POST', data),
    headers: { 'content-type': 'application/json', ...headers },
  });

const mail = (extra: object = {}) => ({
  from: 'Shop <hi@shop.dev>',
  to: 'ann@example.com',
  subject: 'Hello',
  html: '<p>Hi</p>',
  ...extra,
});

const statusOf = async (id: string) =>
  (
    await env.DB.prepare('SELECT status FROM emails WHERE id = ?')
      .bind(id)
      .first<{ status: string }>()
  )?.status;

let full: string;

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p2', 'blog', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('shop.dev', 'p1', 'verified', '')",
    ),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('blog.dev', 'p2', 'pending', '')",
    ),
  ]);
  full = await newKey('full');
});

afterEach(() => vi.restoreAllMocks());

describe('POST /emails', () => {
  it('records the email, queues it and returns its id', async () => {
    const queue = vi.spyOn(env.EVENTS, 'send');
    const res = await send(full, mail({ tags: [{ name: 'kind', value: 'welcome' }] }));
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect(await statusOf(id)).toBe('queued');
    expect(queue).toHaveBeenCalledWith({ kind: 'send', id });
    const got = (await (await withKey(full, `/emails/${id}`)).json()) as Record<string, unknown>;
    expect(got).toMatchObject({
      object: 'email',
      id,
      from: 'Shop <hi@shop.dev>',
      to: ['ann@example.com'],
      html: '<p>Hi</p>',
      last_event: 'queued',
      tags: [{ name: 'kind', value: 'welcome' }],
    });
  });

  it.each([
    ['no from', { from: undefined }, 422],
    ['a bad recipient', { to: ['not-an-address'] }, 422],
    ['no body', { html: undefined }, 422],
    ['an unknown domain', { from: 'a@nope.dev' }, 403],
    ['an unverified domain', { from: 'a@blog.dev' }, 403],
    ['a past scheduled_at', { scheduled_at: '2020-01-01T00:00:00Z' }, 422],
    ['attachment paths', { attachments: [{ filename: 'a.pdf', path: 'https://x' }] }, 422],
  ])('refuses %s', async (_, extra, status) => {
    expect((await send(full, mail(extra))).status).toBe(status);
  });

  it('keeps a domain-limited sending key to its domain', async () => {
    await env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('mail.shop.dev', 'p1', 'verified', '')",
    ).run();
    const key = await newKey('sending', 'mail.shop.dev');
    expect((await send(key, mail())).status).toBe(403);
    expect((await send(key, mail({ from: 'a@mail.shop.dev' }))).status).toBe(200);
    expect((await withKey(key, '/emails')).status).toBe(401);
  });

  it('records test-key emails as delivered without sending, from any domain status', async () => {
    const queue = vi.spyOn(env.EVENTS, 'send');
    const res = await send(await newKey('test'), mail({ from: 'a@blog.dev' }));
    const { id } = (await res.json()) as { id: string };
    expect(await statusOf(id)).toBe('delivered');
    expect(queue).not.toHaveBeenCalled();
  });

  it('stops paused projects and projects over their daily limit', async () => {
    const set = (sql: string) => env.DB.prepare(`UPDATE projects SET ${sql} WHERE id = 'p1'`).run();
    try {
      await set('paused = 1');
      expect((await send(full, mail())).status).toBe(403);
      // The first test already sent one email from p1 today.
      await set('paused = 0, daily_limit = 1');
      const res = await send(full, mail());
      expect(res.status).toBe(429);
      expect(((await res.json()) as { name: string }).name).toBe('daily_quota_exceeded');
    } finally {
      await set('paused = 0, daily_limit = NULL');
    }
  });
});

describe('Idempotency-Key', () => {
  it('replays the first response for the same body and refuses another body', async () => {
    const first = await send(full, mail(), { 'idempotency-key': 'order-1' });
    const again = await send(full, mail(), { 'idempotency-key': 'order-1' });
    expect(await again.json()).toEqual(await first.json());
    const other = await send(full, mail({ subject: 'Changed' }), { 'idempotency-key': 'order-1' });
    expect(other.status).toBe(409);
    expect(((await other.json()) as { name: string }).name).toBe('invalid_idempotent_request');
  });
});

describe('GET /emails', () => {
  it('pages newest first with after and before cursors', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++)
      ids.push(((await (await send(full, mail())).json()) as { id: string }).id);
    type List = { has_more: boolean; data: { id: string }[] };
    const page1 = (await (await withKey(full, '/emails?limit=2')).json()) as List;
    expect(page1.has_more).toBe(true);
    expect(page1.data.map((e) => e.id)).toEqual([ids[2], ids[1]]);
    const page2 = (await (await withKey(full, `/emails?limit=2&after=${ids[1]}`)).json()) as List;
    expect(page2.data[0]?.id).toBe(ids[0]);
    const back = (await (await withKey(full, `/emails?limit=1&before=${ids[1]}`)).json()) as List;
    expect(back.data.map((e) => e.id)).toEqual([ids[2]]);
  });
});

describe('queue delivery', () => {
  const queued = async () => ((await (await send(full, mail())).json()) as { id: string }).id;

  it('marks the email sent with the message id', async () => {
    const id = await queued();
    const spy = vi.spyOn(env.EMAIL, 'send').mockResolvedValue({ messageId: 'm-1' });
    expect(await deliver(env, id, false)).toBe('done');
    expect(spy.mock.calls[0]?.[0]).toMatchObject({ from: 'Shop <hi@shop.dev>', subject: 'Hello' });
    const row = await env.DB.prepare('SELECT status, message_id FROM emails WHERE id = ?')
      .bind(id)
      .first();
    expect(row).toEqual({ status: 'sent', message_id: 'm-1' });
  });

  it('retries transient errors until the last attempt, then records the failure', async () => {
    const id = await queued();
    vi.spyOn(env.EMAIL, 'send').mockRejectedValue(new Error('rate limit exceeded'));
    expect(await deliver(env, id, false)).toBe('retry');
    expect(await statusOf(id)).toBe('queued');
    expect(await deliver(env, id, true)).toBe('done');
    expect(await statusOf(id)).toBe('failed');
  });
});

describe('dashboard /api/emails', () => {
  it('lists with filters and shows the timeline and body', async () => {
    const { id } = (await (await send(full, mail({ to: 'zed@example.com' }))).json()) as {
      id: string;
    };
    const page = (await (await asOwner('/api/emails?q=zed@')).json()) as {
      items: { id: string; project: string }[];
      total: number;
    };
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ id, project: 'shop' });
    const detail = (await (await asOwner(`/api/emails/${id}`)).json()) as {
      events: { type: string }[];
      html: string;
    };
    expect(detail.events.map((e) => e.type)).toEqual(['queued']);
    expect(detail.html).toBe('<p>Hi</p>');
    const counts = (await (await asOwner('/api/counts')).json()) as { emails30d: number };
    expect(counts.emails30d).toBeGreaterThan(0);
  });
});

describe('delivery events', () => {
  it('moves the email to its most telling outcome and records each event', async () => {
    const { id } = (await (await send(full, mail({ to: ['a@x.dev', 'b@x.dev'] }))).json()) as {
      id: string;
    };
    vi.spyOn(env.EMAIL, 'send').mockResolvedValue({ messageId: '<m-ev@cf>' });
    await deliver(env, id, false);
    const event = (type: string, recipient: string, reason?: string) =>
      applySendingEvent(env, {
        type: `cf.email.sending.message.${type}`,
        payload: { messageId: 'm-ev@cf', recipient, ...(reason && { bounce: { reason } }) },
      });
    await event('delivered', 'a@x.dev');
    expect(await statusOf(id)).toBe('delivered');
    await event('bounced', 'b@x.dev', '550 5.1.1 User unknown');
    await event('delivered', 'b@x.dev');
    expect(await statusOf(id)).toBe('bounced');
    const detail = (await (await asOwner(`/api/emails/${id}`)).json()) as {
      events: { type: string; detail: string | null }[];
    };
    expect(detail.events.map((e) => e.type)).toEqual([
      'queued',
      'sent',
      'delivered',
      'bounced',
      'delivered',
    ]);
    expect(detail.events[3]?.detail).toBe('b@x.dev: 550 5.1.1 User unknown');
  });
});

describe('scheduled_at', () => {
  const makeDue = (id: string) =>
    env.DB.prepare('UPDATE emails SET scheduled_at = ? WHERE id = ?')
      .bind(new Date(Date.now() - 1000).toISOString(), id)
      .run();

  it('holds the email until the cron finds it due, then queues it once', async () => {
    const queue = vi.spyOn(env.EVENTS, 'send');
    const batch = vi.spyOn(env.EVENTS, 'sendBatch');
    const { id } = (await (await send(full, mail({ scheduled_at: 'in 10 min' }))).json()) as {
      id: string;
    };
    expect(await statusOf(id)).toBe('scheduled');
    expect(queue).not.toHaveBeenCalled();
    await releaseDue(env);
    expect(batch).not.toHaveBeenCalled();
    await makeDue(id);
    await releaseDue(env);
    await releaseDue(env);
    expect(await statusOf(id)).toBe('queued');
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith([{ body: { kind: 'send', id } }]);
  });

  it('cancels a scheduled email so the cron skips it', async () => {
    const batch = vi.spyOn(env.EVENTS, 'sendBatch');
    const { id } = (await (
      await send(full, mail({ scheduled_at: new Date(Date.now() + 3_600_000).toISOString() }))
    ).json()) as { id: string };
    expect((await withKey(full, `/emails/${id}/cancel`, { method: 'POST' })).status).toBe(200);
    await makeDue(id);
    await releaseDue(env);
    expect(await statusOf(id)).toBe('canceled');
    expect(batch).not.toHaveBeenCalled();
    expect((await withKey(full, `/emails/${id}/cancel`, { method: 'POST' })).status).toBe(422);
  });
});
