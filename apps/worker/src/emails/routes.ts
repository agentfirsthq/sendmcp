// Resend's /emails (POST, GET, GET /:id, Idempotency-Key) and the dashboard's /api/emails.
import { Hono } from 'hono';
import type { Email, EmailDetail, Page, TimelineEvent } from '../../../web/src/lib/types';
import { requireKey, sha256 } from '../api/keys';
import { publicReceiving } from '../inbound/routes';
import {
  type AppEnv,
  body,
  type Ctx,
  daysAgo,
  fail,
  HttpError,
  type KeyAuth,
  limitOf,
  notFound,
  now,
} from '../lib/app';
import { cancelScheduled, reschedule } from './schedule';
import { type Prepared, prepareEmail, type Sender, sendEmail, storeEmail } from './send';
import {
  type EmailRow,
  emailBody,
  getEmailRow,
  listEmailRows,
  parse,
  resendEmail,
  toListItem,
} from './store';

/**
 * Idempotency-Key (E04-02): the first response for 24 hours. A second request with the same key
 * and body gets that response; another body gets 409, and one still running gets 409 too.
 */
async function idempotent(c: Ctx, run: () => Promise<{ status: 200; body: unknown }>) {
  const idemKey = c.req.header('idempotency-key');
  if (!idemKey) {
    const r = await run();
    return c.json(r.body, r.status);
  }
  if (idemKey.length > 256)
    fail(422, 'validation_error', 'Idempotency-Key must be at most 256 characters');
  const keyId = c.var.key.id;
  const hash = await sha256(await c.req.raw.clone().text());
  const db = c.env.DB;
  await db
    .prepare('DELETE FROM idempotency WHERE key_id = ? AND idem_key = ? AND created_at < ?')
    .bind(keyId, idemKey, new Date(Date.now() - 86_400_000).toISOString())
    .run();
  const claimed = await db
    .prepare(
      "INSERT OR IGNORE INTO idempotency (key_id, idem_key, body_hash, status, response, created_at) VALUES (?, ?, ?, 0, '', ?)",
    )
    .bind(keyId, idemKey, hash, now())
    .run();
  if (!claimed.meta.changes) {
    const prev = await db
      .prepare(
        'SELECT body_hash, status, response FROM idempotency WHERE key_id = ? AND idem_key = ?',
      )
      .bind(keyId, idemKey)
      .first<{ body_hash: string; status: number; response: string }>();
    if (prev?.body_hash !== hash)
      fail(
        409,
        'invalid_idempotent_request',
        'Same idempotency key used with a different request payload. Change your idempotency key or payload.',
      );
    if (!prev.status)
      fail(
        409,
        'concurrent_idempotent_requests',
        'Same idempotency key used while original request is still in progress. Try the request again later.',
      );
    return c.json(JSON.parse(prev.response), 200);
  }
  try {
    const r = await run();
    await db
      .prepare('UPDATE idempotency SET status = ?, response = ? WHERE key_id = ? AND idem_key = ?')
      .bind(r.status, JSON.stringify(r.body), keyId, idemKey)
      .run();
    return c.json(r.body, r.status);
  } catch (err) {
    // A failed request may be retried with the same key.
    await db
      .prepare('DELETE FROM idempotency WHERE key_id = ? AND idem_key = ?')
      .bind(keyId, idemKey)
      .run();
    throw err;
  }
}

const keySender = (key: KeyAuth): Sender => ({
  keyId: key.id,
  keyName: key.name,
  test: key.permission === 'test',
  domain: key.domain,
  projects: null,
});

/** Resend's batch limit. */
const MAX_BATCH = 100;

/** Public: Resend's /emails. Sending keys may only send; reading needs a full access key. */
export const publicEmails = new Hono<AppEnv>()
  .route('/receiving', publicReceiving)
  .post('/', requireKey('sending'), (c) =>
    idempotent(c, async () => {
      const id = await sendEmail(c.env, keySender(c.var.key), await body(c));
      return { status: 200, body: { id } };
    }),
  )
  // E12-01: every email is checked before any is stored. Strict (the default) fails the
  // whole batch on one bad email; `x-batch-validation: permissive` sends the valid ones.
  .post('/batch', requireKey('sending'), (c) =>
    idempotent(c, async () => {
      const items: unknown = await c.req.json().catch(() => undefined);
      if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH)
        fail(422, 'validation_error', `Body must be an array of 1 to ${MAX_BATCH} emails`);
      const permissive = c.req.header('x-batch-validation') === 'permissive';
      const sender = keySender(c.var.key);
      const ready: Prepared[] = [];
      const errors: { index: number; message: string }[] = [];
      for (const [index, item] of items.entries()) {
        try {
          if (typeof item !== 'object' || item === null || Array.isArray(item))
            fail(422, 'validation_error', 'Each email must be a JSON object');
          if (item.attachments !== undefined || item.scheduled_at !== undefined)
            fail(422, 'validation_error', 'Batch emails take no `attachments` or `scheduled_at`');
          ready.push(await prepareEmail(c.env, sender, item));
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          if (!permissive) throw new HttpError(e.status, e.name, `emails[${index}]: ${e.message}`);
          errors.push({ index, message: e.message });
        }
      }
      // note: the daily limit is checked per email before any is stored, so one batch can pass
      // it by up to 99; counting the batch into the check would close that.
      const data = [];
      for (const p of ready) data.push({ id: await storeEmail(c.env, sender, p) });
      return { status: 200, body: permissive ? { data, errors } : { data } };
    }),
  )
  .get('/', requireKey('full'), async (c) => {
    const { rows, hasMore } = await listEmailRows(c.env.DB, {
      limit: limitOf(c.req.query('limit')),
      after: c.req.query('after'),
      before: c.req.query('before'),
    });
    return c.json({ object: 'list', has_more: hasMore, data: rows.map(toListItem) });
  })
  .get('/:id', requireKey('full'), async (c) => {
    const row = await getEmailRow(c.env.DB, c.req.param('id') as string);
    if (!row) notFound('Email');
    return c.json(await resendEmail(c.env, row));
  })
  .patch('/:id', requireKey('sending'), async (c) => {
    const id = c.req.param('id') as string;
    await reschedule(c.env, id, (await body(c)).scheduled_at);
    return c.json({ object: 'email', id });
  })
  .post('/:id/cancel', requireKey('sending'), async (c) => {
    const id = c.req.param('id') as string;
    await cancelScheduled(c.env, id);
    return c.json({ object: 'email', id });
  });

const STATUS_FILTER: Record<string, string[]> = {
  // A handed-off email counts as delivered until an event says otherwise: a domain without an
  // event subscription never reports one.
  delivered: ['sent', 'delivered'],
  bounced: ['bounced', 'complained', 'failed'],
  delayed: ['queued'],
  scheduled: [],
};

const EVENT_LABEL: Record<string, string> = {
  scheduled: 'Scheduled',
  canceled: 'Canceled',
  queued: 'Queued',
  sent: 'Handed to Cloudflare',
  delivered: 'Delivered',
  deferred: 'Delayed, Cloudflare retries',
  bounced: 'Bounced',
  rejected: 'Rejected before sending',
  complained: 'Marked as spam',
  failed: 'Failed',
  opened: 'Opened',
  clicked: 'Clicked',
};

type DashboardRow = EmailRow & { project: string };

const toDashboardEmail = (r: DashboardRow): Email => ({
  id: r.id,
  from: r.from_addr,
  to: parse(r.to_addrs).join(', '),
  subject: r.subject,
  status: r.status,
  project: r.project,
  domain: r.domain,
  keyName: r.key_name,
  createdAt: r.created_at,
});

const DASHBOARD_FROM = 'FROM emails e JOIN projects p ON p.id = e.project_id';

/** Mounted at /api/emails, behind the owner check. */
export const dashboardEmails = new Hono<AppEnv>()
  .get('/', async (c) => {
    const q = c.req.query();
    const where = ['e.created_at >= ?'];
    const args: unknown[] = [daysAgo(Number(q.days) || 30)];
    const statuses = q.status ? STATUS_FILTER[q.status] : undefined;
    if (statuses) {
      if (!statuses.length) return c.json({ items: [], total: 0 } satisfies Page<Email>);
      where.push(`e.status IN (${statuses.map(() => '?').join(', ')})`);
      args.push(...statuses);
    }
    for (const [param, column] of [
      ['domain', 'e.domain'],
      ['key', 'e.key_name'],
    ] as const) {
      const value = q[param];
      if (value) {
        where.push(`${column} = ?`);
        args.push(value);
      }
    }
    if (q.q) {
      where.push("(e.id = ? OR e.to_addrs LIKE ? ESCAPE '\\')");
      args.push(q.q, `%${q.q.replace(/[\\%_]/g, '\\$&')}%`);
    }
    const sql = `${DASHBOARD_FROM} WHERE ${where.join(' AND ')}`;
    // note: the dashboard shows the newest 200; cursor paging joins when the list UI gets it.
    const [rows, total] = await Promise.all([
      c.env.DB.prepare(
        `SELECT e.*, p.name AS project ${sql} ORDER BY e.created_at DESC, e.id DESC LIMIT 200`,
      )
        .bind(...args)
        .all<DashboardRow>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS n ${sql}`)
        .bind(...args)
        .first<{ n: number }>(),
    ]);
    return c.json({
      items: rows.results.map(toDashboardEmail),
      total: total?.n ?? 0,
    } satisfies Page<Email>);
  })
  .get('/:id', async (c) => {
    const id = c.req.param('id');
    const row = await c.env.DB.prepare(
      `SELECT e.*, p.name AS project ${DASHBOARD_FROM} WHERE e.id = ?`,
    )
      .bind(id)
      .first<DashboardRow>();
    if (!row) notFound('Email');
    const [{ results }, bodies] = await Promise.all([
      c.env.DB.prepare('SELECT type, detail, at FROM email_events WHERE email_id = ? ORDER BY id')
        .bind(id)
        .all<{ type: TimelineEvent['type']; detail: string | null; at: string }>(),
      emailBody(c.env, id),
    ]);
    const detail: EmailDetail = {
      ...toDashboardEmail(row),
      events: results.map((e) => ({
        type: e.type,
        label: EVENT_LABEL[e.type] ?? e.type,
        at: e.at,
        ...(e.detail && { detail: e.detail }),
      })),
      ...bodies,
    };
    return c.json(detail);
  })
  .post('/:id/cancel', async (c) => {
    await cancelScheduled(c.env, c.req.param('id'));
    return c.json({ ok: true });
  });
