// Email rows in D1 and bodies in R2: what lists, filters, quotas and the timeline read.
import { notFound, now } from '../lib/app';
import type { Payload } from './send';

export interface EmailRow {
  id: string;
  project_id: string;
  domain: string;
  key_id: string | null;
  key_name: string;
  from_addr: string;
  to_addrs: string;
  cc_addrs: string;
  bcc_addrs: string;
  reply_to: string;
  subject: string;
  tags: string;
  status:
    | 'scheduled'
    | 'canceled'
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'bounced'
    | 'complained'
    | 'failed';
  message_id: string | null;
  test: number;
  scheduled_at: string | null;
  created_at: string;
}

export const addEvent = (
  db: D1Database,
  id: string,
  type: string,
  detail: string | null = null,
  at = now(),
) =>
  db
    .prepare('INSERT INTO email_events (email_id, type, detail, at) VALUES (?, ?, ?, ?)')
    .bind(id, type, detail, at);

export const parse = (s: string) => JSON.parse(s) as string[];

/** Resend's list item shape. */
export const toListItem = (r: EmailRow) => ({
  id: r.id,
  to: parse(r.to_addrs),
  from: r.from_addr,
  created_at: r.created_at,
  subject: r.subject,
  bcc: parse(r.bcc_addrs),
  cc: parse(r.cc_addrs),
  reply_to: parse(r.reply_to),
  last_event: r.status,
  scheduled_at: null,
});

export const getEmailRow = (db: D1Database, id: string) =>
  db.prepare('SELECT * FROM emails WHERE id = ?').bind(id).first<EmailRow>();

/** html and text from R2; empty strings once retention removed the body. */
export async function emailBody(env: Env, id: string) {
  const blob = await env.BLOBS.get(`emails/${id}.json`);
  const p = blob ? ((await blob.json()) as Payload) : null;
  return { html: p?.html ?? '', text: p?.text ?? '' };
}

export async function resendEmail(env: Env, r: EmailRow) {
  return {
    object: 'email',
    ...toListItem(r),
    ...(await emailBody(env, r.id)),
    tags: JSON.parse(r.tags),
  };
}

/** Cursor pagination over (created_at, id), newest first, like Resend's `after` and `before`. */
export async function listEmailRows(
  db: D1Database,
  opts: { limit: number; after?: string | undefined; before?: string | undefined },
) {
  const cursorId = opts.after ?? opts.before;
  const cursor = cursorId ? await getEmailRow(db, cursorId) : null;
  if (cursorId && !cursor) notFound('Email');
  const where = !cursor
    ? ''
    : opts.after
      ? 'WHERE (created_at, id) < (?, ?)'
      : 'WHERE (created_at, id) > (?, ?)';
  const order = opts.before ? 'ASC' : 'DESC';
  const stmt = db.prepare(
    `SELECT * FROM emails ${where} ORDER BY created_at ${order}, id ${order} LIMIT ?`,
  );
  const args = cursor ? [cursor.created_at, cursor.id, opts.limit + 1] : [opts.limit + 1];
  const { results } = await stmt.bind(...args).all<EmailRow>();
  const page = results.slice(0, opts.limit);
  return { rows: opts.before ? page.reverse() : page, hasMore: results.length > opts.limit };
}

/** Real (non-test) sends since `since`, for one project or all. */
export async function countSent(db: D1Database, since: string, projectId?: string) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM emails WHERE test = 0 AND created_at >= ?${projectId ? ' AND project_id = ?' : ''}`,
    )
    .bind(since, ...(projectId ? [projectId] : []))
    .first<{ n: number }>();
  return row?.n ?? 0;
}
