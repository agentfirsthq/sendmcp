// Resend's /webhooks (full access keys) and the dashboard's /api/webhooks with the delivery log.
import { Hono } from 'hono';
import type { Webhook, WebhookDelivery, WebhookDetail } from '../../../web/src/lib/types';
import { requireKey } from '../api/keys';
import { type AppEnv, body, fail, newId, notFound, now } from '../lib/app';
import { newSecret, WEBHOOK_EVENTS, type WebhookMessage } from './emit';

interface WebhookRow {
  id: string;
  endpoint: string;
  events: string;
  domain: string | null;
  secret: string;
  status: 'enabled' | 'disabled';
  created_at: string;
}

interface DeliveryRow {
  id: string;
  event: string;
  subject_id: string | null;
  payload: string;
  status: WebhookDelivery['status'];
  attempts: number;
  response_status: number | null;
  response_body: string | null;
  created_at: string;
  updated_at: string;
}

interface WebhookInput {
  endpoint: unknown;
  events: unknown;
  domain: unknown;
  status: unknown;
  enabled: unknown;
}

/** Checks the fields that are present; `create` makes endpoint and events required. */
async function parseInput(db: D1Database, b: Partial<WebhookInput>, create: boolean) {
  const out: { endpoint?: string; events?: string[]; domain?: string | null } = {};
  if (b.endpoint !== undefined || create) {
    const url = typeof b.endpoint === 'string' ? URL.parse(b.endpoint) : null;
    if (url?.protocol !== 'https:')
      fail(422, 'validation_error', '`endpoint` must be an https:// URL');
    out.endpoint = url.href;
  }
  if (b.events !== undefined || create) {
    const known = WEBHOOK_EVENTS as readonly unknown[];
    if (!Array.isArray(b.events) || !b.events.length || !b.events.every((e) => known.includes(e)))
      fail(422, 'validation_error', `\`events\` must list some of: ${WEBHOOK_EVENTS.join(', ')}`);
    out.events = [...new Set(b.events as string[])];
  }
  if (b.domain !== undefined) {
    if (b.domain !== null && typeof b.domain !== 'string')
      fail(422, 'validation_error', '`domain` is a domain name or null');
    if (
      b.domain &&
      !(await db.prepare('SELECT 1 FROM domains WHERE name = ?').bind(b.domain).first())
    )
      notFound('Domain');
    out.domain = b.domain || null;
  }
  return out;
}

const getRow = async (db: D1Database, id: string) =>
  (await db.prepare('SELECT * FROM webhooks WHERE id = ?').bind(id).first<WebhookRow>()) ??
  notFound('Webhook');

async function insert(db: D1Database, input: Awaited<ReturnType<typeof parseInput>>) {
  const row: WebhookRow = {
    id: newId(),
    endpoint: input.endpoint as string,
    events: JSON.stringify(input.events),
    domain: input.domain ?? null,
    secret: newSecret(),
    status: 'enabled',
    created_at: now(),
  };
  await db
    .prepare(
      'INSERT INTO webhooks (id, endpoint, events, domain, secret, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(row.id, row.endpoint, row.events, row.domain, row.secret, row.status, row.created_at)
    .run();
  return row;
}

async function update(
  db: D1Database,
  id: string,
  input: Awaited<ReturnType<typeof parseInput>> & { status?: WebhookRow['status'] },
) {
  const sets: [string, unknown][] = [
    ['endpoint', input.endpoint],
    ['events', input.events && JSON.stringify(input.events)],
    ['domain', input.domain],
    ['status', input.status],
  ].filter(([, v]) => v !== undefined) as [string, unknown][];
  await getRow(db, id);
  if (!sets.length) fail(422, 'validation_error', 'Nothing to change');
  await db
    .prepare(`UPDATE webhooks SET ${sets.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .bind(...sets.map(([, v]) => v), id)
    .run();
}

const resendWebhook = (r: WebhookRow) => ({
  object: 'webhook',
  id: r.id,
  created_at: r.created_at,
  status: r.status,
  endpoint: r.endpoint,
  events: JSON.parse(r.events) as string[],
});

/** Public: Resend's /webhooks, for full access keys. */
export const publicWebhooks = new Hono<AppEnv>()
  .use(requireKey('full'))
  .post('/', async (c) => {
    const row = await insert(c.env.DB, await parseInput(c.env.DB, await body(c), true));
    return c.json({ object: 'webhook', id: row.id, signing_secret: row.secret }, 201);
  })
  .get('/', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM webhooks ORDER BY created_at DESC',
    ).all<WebhookRow>();
    // note: a handful of webhooks per install, so one page; Resend's cursors join if that changes.
    return c.json({ object: 'list', has_more: false, data: results.map(resendWebhook) });
  })
  .get('/:id', async (c) => {
    const row = await getRow(c.env.DB, c.req.param('id'));
    return c.json({ ...resendWebhook(row), signing_secret: row.secret });
  })
  .patch('/:id', async (c) => {
    const b = await body<WebhookInput>(c);
    if (b.status !== undefined && b.status !== 'enabled' && b.status !== 'disabled')
      fail(422, 'validation_error', '`status` is enabled or disabled');
    const id = c.req.param('id');
    await update(c.env.DB, id, {
      ...(await parseInput(c.env.DB, b, false)),
      ...(b.status !== undefined && { status: b.status as WebhookRow['status'] }),
    });
    return c.json({ object: 'webhook', id });
  })
  .delete('/:id', async (c) => {
    const id = c.req.param('id');
    await getRow(c.env.DB, id);
    await c.env.DB.prepare('DELETE FROM webhooks WHERE id = ?').bind(id).run();
    return c.json({ object: 'webhook', id, deleted: true });
  });

const toDelivery = (d: DeliveryRow): WebhookDelivery => ({
  id: d.id,
  event: d.event,
  subjectId: d.subject_id,
  status: d.status,
  attempts: d.attempts,
  responseStatus: d.response_status,
  responseBody: d.response_body,
  payload: d.payload,
  createdAt: d.created_at,
  updatedAt: d.updated_at,
});

type ListRow = WebhookRow & {
  last_status: DeliveryRow['status'] | null;
  last_response: number | null;
  last_at: string | null;
};

const toWebhook = (r: ListRow): Webhook => ({
  id: r.id,
  endpoint: r.endpoint,
  events: JSON.parse(r.events),
  domain: r.domain,
  enabled: r.status === 'enabled',
  createdAt: r.created_at,
  lastDelivery: r.last_at
    ? { status: r.last_status ?? 'pending', responseStatus: r.last_response, at: r.last_at }
    : null,
});

const LIST_SELECT = `SELECT w.*, d.status AS last_status, d.response_status AS last_response,
    d.updated_at AS last_at
  FROM webhooks w LEFT JOIN webhook_deliveries d ON d.id = (
    SELECT id FROM webhook_deliveries WHERE webhook_id = w.id ORDER BY created_at DESC LIMIT 1)`;

async function detail(db: D1Database, id: string): Promise<WebhookDetail> {
  const [row, deliveries] = await Promise.all([
    db.prepare(`${LIST_SELECT} WHERE w.id = ?`).bind(id).first<ListRow>(),
    db
      .prepare(
        'SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 50',
      )
      .bind(id)
      .all<DeliveryRow>(),
  ]);
  if (!row) notFound('Webhook');
  return { ...toWebhook(row), secret: row.secret, deliveries: deliveries.results.map(toDelivery) };
}

/** Mounted at /api/webhooks, behind the owner check. */
export const dashboardWebhooks = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { results } = await c.env.DB.prepare(
      `${LIST_SELECT} ORDER BY w.created_at DESC`,
    ).all<ListRow>();
    return c.json(results.map(toWebhook));
  })
  .post('/', async (c) => {
    const row = await insert(c.env.DB, await parseInput(c.env.DB, await body(c), true));
    return c.json(await detail(c.env.DB, row.id), 201);
  })
  .get('/:id', async (c) => c.json(await detail(c.env.DB, c.req.param('id'))))
  .patch('/:id', async (c) => {
    const b = await body<WebhookInput>(c);
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean')
      fail(422, 'validation_error', '`enabled` is true or false');
    const id = c.req.param('id');
    await update(c.env.DB, id, {
      ...(await parseInput(c.env.DB, b, false)),
      ...(b.enabled !== undefined && { status: b.enabled ? 'enabled' : 'disabled' }),
    });
    return c.json(await detail(c.env.DB, id));
  })
  .delete('/:id', async (c) => {
    await c.env.DB.prepare('DELETE FROM webhooks WHERE id = ?').bind(c.req.param('id')).run();
    return c.body(null, 204);
  })
  // Sends a delivery again as it was first built, under the same svix-id.
  .post('/deliveries/:id/replay', async (c) => {
    const id = c.req.param('id');
    const done = await c.env.DB.prepare(
      "UPDATE webhook_deliveries SET status = 'pending', updated_at = ? WHERE id = ?",
    )
      .bind(now(), id)
      .run();
    if (!done.meta.changes) notFound('Delivery');
    await c.env.EVENTS.send({ kind: 'webhook', id } satisfies WebhookMessage);
    return c.json({ ok: true });
  });

type WebhookLink = { id: string; url: string; status: number | null };

/** The webhook that gets `email.received` for a domain, with the status of its last such post. */
export const receivingWebhook = (db: D1Database, domain: string) =>
  db
    .prepare(
      `SELECT w.id, w.endpoint AS url, (SELECT response_status FROM webhook_deliveries
           WHERE webhook_id = w.id AND event = 'email.received' ORDER BY created_at DESC LIMIT 1)
           AS status
         FROM webhooks w WHERE w.status = 'enabled' AND (w.domain IS NULL OR w.domain = ?)
           AND EXISTS (SELECT 1 FROM json_each(w.events) WHERE value = 'email.received')
         ORDER BY w.domain IS NULL, w.created_at DESC LIMIT 1`,
    )
    .bind(domain)
    .first<WebhookLink>();

/** The latest webhook post about one email or received message. */
export const deliveryFor = (db: D1Database, subjectId: string) =>
  db
    .prepare(
      `SELECT w.id, w.endpoint AS url, d.response_status AS status
         FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
         WHERE d.subject_id = ? ORDER BY d.created_at DESC LIMIT 1`,
    )
    .bind(subjectId)
    .first<WebhookLink>();
