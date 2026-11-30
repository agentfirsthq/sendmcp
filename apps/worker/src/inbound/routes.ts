// Received email (E09-02): the dashboard's /api/inbound and Resend's /emails/receiving.
import { Hono } from 'hono';
import type { Inbound, InboundDetail, Page } from '../../../web/src/lib/types';
import { requireKey } from '../api/keys';
import { type AppEnv, limitOf, notFound } from '../lib/app';
import { deliveryFor } from '../webhooks/routes';
import { rawKey } from './receive';

interface InboundRow {
  id: string;
  domain: string;
  project: string;
  from_addr: string;
  to_addr: string;
  subject: string;
  message_id: string | null;
  headers: string;
  text: string | null;
  html: string | null;
  size: number;
  unread: number;
  received_at: string;
}

const FROM =
  'FROM inbound i JOIN domains d ON d.name = i.domain JOIN projects p ON p.id = d.project_id';
const SELECT = `SELECT i.*, p.name AS project ${FROM}`;

const getRow = (db: D1Database, id: string) =>
  db.prepare(`${SELECT} WHERE i.id = ?`).bind(id).first<InboundRow>();

const toInbound = (r: InboundRow): Inbound => ({
  id: r.id,
  from: r.from_addr,
  to: r.to_addr,
  subject: r.subject,
  project: r.project,
  domain: r.domain,
  receivedAt: r.received_at,
  unread: r.unread === 1,
});

export const countUnread = async (db: D1Database) =>
  (await db.prepare('SELECT COUNT(*) AS n FROM inbound WHERE unread = 1').first<{ n: number }>())
    ?.n ?? 0;

/** The raw message as an .eml download. */
async function rawEml(env: Env, id: string) {
  const blob = (await env.BLOBS.get(rawKey(id))) ?? notFound('Message');
  return new Response(blob.body, {
    headers: {
      'content-type': 'message/rfc822',
      'content-disposition': `attachment; filename="${id}.eml"`,
    },
  });
}

/** Mounted at /api/inbound, behind the owner check. */
export const dashboardInbound = new Hono<AppEnv>()
  .get('/', async (c) => {
    // `address` is one address or a whole receiving subdomain.
    const address = c.req.query('address')?.toLowerCase();
    const where = address ? "WHERE i.to_addr = ? OR i.to_addr LIKE '%@' || ?" : '';
    const args = address ? [address, address] : [];
    // note: the newest 200, like the email list; cursor paging joins when the list UI gets it.
    const [rows, total] = await Promise.all([
      c.env.DB.prepare(`${SELECT} ${where} ORDER BY i.received_at DESC, i.id DESC LIMIT 200`)
        .bind(...args)
        .all<InboundRow>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS n ${FROM} ${where}`)
        .bind(...args)
        .first<{ n: number }>(),
    ]);
    return c.json({
      items: rows.results.map(toInbound),
      total: total?.n ?? 0,
    } satisfies Page<Inbound>);
  })
  .get('/:id', async (c) => {
    const row = (await getRow(c.env.DB, c.req.param('id'))) ?? notFound('Message');
    if (row.unread)
      await c.env.DB.prepare('UPDATE inbound SET unread = 0 WHERE id = ?').bind(row.id).run();
    const detail: InboundDetail = {
      ...toInbound(row),
      unread: false,
      webhook: await deliveryFor(c.env.DB, row.id),
      sizeBytes: row.size,
      text: row.text ?? '',
      html: row.html ?? '',
    };
    return c.json(detail);
  })
  .get('/:id/raw', (c) => rawEml(c.env, c.req.param('id')));

const resendItem = (r: InboundRow) => ({
  object: 'email',
  id: r.id,
  to: [r.to_addr],
  from: r.from_addr,
  created_at: r.received_at,
  subject: r.subject,
  message_id: r.message_id,
  bcc: [],
  cc: [],
  attachments: [],
});

/** Public: Resend's /emails/receiving, full access keys only. Mounted before /emails/:id. */
export const publicReceiving = new Hono<AppEnv>()
  .use(requireKey('full'))
  .get('/', async (c) => {
    const limit = limitOf(c.req.query('limit'));
    const after = c.req.query('after');
    const before = c.req.query('before');
    const cursorId = after ?? before;
    const cursor = cursorId ? ((await getRow(c.env.DB, cursorId)) ?? notFound('Email')) : null;
    const where = !cursor
      ? ''
      : after
        ? 'WHERE (i.received_at, i.id) < (?, ?)'
        : 'WHERE (i.received_at, i.id) > (?, ?)';
    const order = before ? 'ASC' : 'DESC';
    const { results } = await c.env.DB.prepare(
      `${SELECT} ${where} ORDER BY i.received_at ${order}, i.id ${order} LIMIT ?`,
    )
      .bind(...(cursor ? [cursor.received_at, cursor.id] : []), limit + 1)
      .all<InboundRow>();
    const page = results.slice(0, limit);
    return c.json({
      object: 'list',
      has_more: results.length > limit,
      data: (before ? page.reverse() : page).map(resendItem),
    });
  })
  .get('/:id', async (c) => {
    const row = (await getRow(c.env.DB, c.req.param('id'))) ?? notFound('Email');
    return c.json({
      ...resendItem(row),
      html: row.html,
      text: row.text,
      headers: Object.fromEntries(
        (JSON.parse(row.headers) as { name: string; value: string }[]).map((h) => [
          h.name.toLowerCase(),
          h.value,
        ]),
      ),
      reply_to: [],
    });
  })
  .get('/:id/raw', (c) => rawEml(c.env, c.req.param('id')));
