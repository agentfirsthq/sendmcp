// Scheduled sending (M4): `scheduled_at` on send, reschedule, cancel, and the cron that queues
// due emails.
import { fail, notFound, now } from '../lib/app';
import type { SendMessage } from './send';
import { addEvent, type EmailRow, getEmailRow } from './store';

const MAX_AHEAD_DAYS = 30;
const DAY_MS = 86_400_000;
const UNIT_MS: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: DAY_MS };

/** Events a test key's email gets instead of a real send. */
export const TEST_EVENTS = [
  ['queued', null],
  ['sent', 'Test key: recorded, not sent'],
  ['delivered', 'Test key: recorded, not sent'],
] as const;

/** An ISO 8601 date or "in N minutes/hours/days" (Resend's natural form) → an ISO string. */
export function parseScheduledAt(value: unknown): string {
  if (typeof value !== 'string') fail(422, 'validation_error', '`scheduled_at` must be a string');
  const rel = value.trim().match(/^in (\d+) (min|minute|hour|day)s?$/i);
  const unit = rel?.[2]?.toLowerCase();
  const ms = rel
    ? Date.now() + Number(rel[1]) * (UNIT_MS[unit === 'min' ? 'minute' : (unit as string)] ?? 0)
    : Date.parse(value);
  if (Number.isNaN(ms))
    fail(
      422,
      'validation_error',
      '`scheduled_at` must be an ISO 8601 date or "in N minutes", "in N hours", "in N days"',
    );
  if (ms <= Date.now()) fail(422, 'validation_error', '`scheduled_at` must be in the future');
  if (ms > Date.now() + MAX_AHEAD_DAYS * DAY_MS)
    fail(422, 'validation_error', `\`scheduled_at\` must be within ${MAX_AHEAD_DAYS} days`);
  return new Date(ms).toISOString();
}

async function scheduledRow(db: D1Database, id: string, action: string) {
  const row = await getEmailRow(db, id);
  if (!row) notFound('Email');
  if (row.status !== 'scheduled')
    fail(
      422,
      'validation_error',
      `Only a scheduled email can be ${action}; this one is ${row.status}`,
    );
  return row;
}

/** Moves a scheduled email to a new time. */
export async function reschedule(env: Env, id: string, value: unknown) {
  await scheduledRow(env.DB, id, 'rescheduled');
  const at = parseScheduledAt(value);
  await env.DB.batch([
    env.DB.prepare("UPDATE emails SET scheduled_at = ? WHERE id = ? AND status = 'scheduled'").bind(
      at,
      id,
    ),
    addEvent(env.DB, id, 'scheduled', `Rescheduled for ${at}`),
  ]);
}

/** Cancels a scheduled email before the cron queues it. */
export async function cancelScheduled(env: Env, id: string) {
  await scheduledRow(env.DB, id, 'canceled');
  const res = await env.DB.prepare(
    "UPDATE emails SET status = 'canceled' WHERE id = ? AND status = 'scheduled'",
  )
    .bind(id)
    .run();
  // The cron took it in between: it is on its way.
  if (!res.meta.changes) fail(422, 'validation_error', 'This email is already being sent');
  await addEvent(env.DB, id, 'canceled').run();
}

/** Cron: queues every scheduled email that is due. The status guard makes a row go out once. */
export async function releaseDue(env: Env) {
  const at = now();
  const { results } = await env.DB.prepare(
    "SELECT id, test FROM emails WHERE status = 'scheduled' AND scheduled_at <= ? LIMIT 500",
  )
    .bind(at)
    .all<Pick<EmailRow, 'id' | 'test'>>();
  const queue: SendMessage[] = [];
  for (const { id, test } of results) {
    const claimed = await env.DB.prepare(
      "UPDATE emails SET status = ? WHERE id = ? AND status = 'scheduled'",
    )
      .bind(test ? 'delivered' : 'queued', id)
      .run();
    if (!claimed.meta.changes) continue;
    await env.DB.batch(
      (test ? TEST_EVENTS : [['queued', null] as const]).map(([type, detail]) =>
        addEvent(env.DB, id, type, detail, at),
      ),
    );
    if (!test) queue.push({ kind: 'send', id });
  }
  // sendBatch takes at most 100 messages.
  for (let i = 0; i < queue.length; i += 100)
    await env.EVENTS.sendBatch(queue.slice(i, i + 100).map((body) => ({ body })));
}
