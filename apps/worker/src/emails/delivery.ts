// Queue side: hands queued emails to the Email Sending binding and applies Cloudflare's
// delivery events to them.
import { fromBase64, now } from '../lib/app';
import { emitEmail, type WebhookEvent } from '../webhooks/emit';
import type { Payload } from './send';
import { addEvent, type EmailRow, getEmailRow } from './store';
import { trackedHtml } from './tracking';

/** Cloudflare writes message ids with or without angle brackets; stored and matched without. */
const bareId = (id: string) => id.replace(/^<|>$/g, '');

/** One Email Sending event, published to the queue by the domain's event subscription. */
export interface SendingEvent {
  type: string;
  payload?: {
    messageId?: string;
    recipient?: string;
    delivery?: { smtpResponse?: string };
    bounce?: { reason?: string };
    failure?: { reason?: string };
  };
  metadata?: { eventTimestamp?: string };
}

// An email holds its most telling outcome: a bounce after one recipient's delivery wins,
// a late delivery never hides a bounce. deferred only adds to the timeline.
const RANK: EmailRow['status'][] = [
  'queued',
  'sent',
  'delivered',
  'failed',
  'bounced',
  'complained',
];
const WEBHOOK_EVENT: Record<string, WebhookEvent> = {
  delivered: 'email.delivered',
  deferred: 'email.delivery_delayed',
  bounced: 'email.bounced',
  failed: 'email.failed',
  rejected: 'email.failed',
  complained: 'email.complained',
};
const EVENT_STATUS: Record<string, EmailRow['status'] | null> = {
  delivered: 'delivered',
  deferred: null,
  bounced: 'bounced',
  failed: 'failed',
  rejected: 'failed',
  complained: 'complained',
};

/** Records a delivery event on the email it belongs to. Events for unknown messages are dropped. */
export async function applySendingEvent(env: Env, e: SendingEvent) {
  const kind = e.type.replace(/^cf\.email\.sending\.message\./, '');
  const messageId = e.payload?.messageId;
  if (!(kind in EVENT_STATUS) || !messageId) return;
  const row = await env.DB.prepare('SELECT * FROM emails WHERE message_id = ?')
    .bind(bareId(messageId))
    .first<EmailRow>();
  if (!row) return;
  const p = e.payload ?? {};
  const why = p.bounce?.reason ?? p.failure?.reason ?? p.delivery?.smtpResponse;
  const detail = [p.recipient, why].filter(Boolean).join(': ') || null;
  const next = EVENT_STATUS[kind];
  // note: queues deliver at least once, so a redelivered event can repeat a timeline row.
  await env.DB.batch([
    addEvent(env.DB, row.id, kind, detail, e.metadata?.eventTimestamp ?? now()),
    ...(next && RANK.indexOf(next) > RANK.indexOf(row.status)
      ? [env.DB.prepare('UPDATE emails SET status = ? WHERE id = ?').bind(next, row.id)]
      : []),
  ]);
  const extra =
    kind === 'bounced'
      ? { bounce: { message: why ?? '' } }
      : kind === 'failed' || kind === 'rejected'
        ? { failed: { reason: why ?? '' } }
        : {};
  await emitEmail(env, WEBHOOK_EVENT[kind] as WebhookEvent, row, extra);
}

// note: the binding's error shapes are not documented yet (Email Sending is in beta), so transient
// means the message reads like a rate limit, timeout or outage; tighten when Cloudflare documents codes.
const TRANSIENT = /rate|limit|timeout|timed out|temporar|unavailable|internal|try again|\b5\d\d\b/i;

/** Hands one queued email to Cloudflare. `retry` asks the queue to try again later. */
export async function deliver(
  env: Env,
  id: string,
  lastAttempt: boolean,
): Promise<'done' | 'retry'> {
  const row = await getEmailRow(env.DB, id);
  if (row?.status !== 'queued') return 'done';
  const blob = await env.BLOBS.get(`emails/${id}.json`);
  if (!blob) {
    await env.DB.batch([
      env.DB.prepare("UPDATE emails SET status = 'failed' WHERE id = ?").bind(id),
      addEvent(env.DB, id, 'failed', 'The stored request body is missing'),
    ]);
    await emitEmail(env, 'email.failed', row, {
      failed: { reason: 'The stored request body is missing' },
    });
    return 'done';
  }
  const p = (await blob.json()) as Payload;
  const html = p.html && (await trackedHtml(env, id, row.domain, p.html));
  try {
    const { messageId } = await env.EMAIL.send({
      from: p.from,
      to: p.to,
      ...(p.cc.length && { cc: p.cc }),
      ...(p.bcc.length && { bcc: p.bcc }),
      ...(p.replyTo[0] && { replyTo: p.replyTo[0] }),
      subject: p.subject,
      ...(html && { html }),
      ...(p.text && { text: p.text }),
      ...(p.headers && { headers: p.headers }),
      ...(p.attachments && {
        attachments: p.attachments.map((a) =>
          a.contentId
            ? {
                disposition: 'inline' as const,
                contentId: a.contentId,
                filename: a.filename,
                type: a.contentType,
                content: fromBase64(a.content),
              }
            : {
                disposition: 'attachment' as const,
                filename: a.filename,
                type: a.contentType,
                content: fromBase64(a.content),
              },
        ),
      }),
    });
    await env.DB.batch([
      env.DB.prepare("UPDATE emails SET status = 'sent', message_id = ? WHERE id = ?").bind(
        bareId(messageId),
        id,
      ),
      addEvent(env.DB, id, 'sent', messageId),
    ]);
    await emitEmail(env, 'email.sent', row);
    return 'done';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (TRANSIENT.test(message) && !lastAttempt) return 'retry';
    await env.DB.batch([
      env.DB.prepare("UPDATE emails SET status = 'failed' WHERE id = ?").bind(id),
      addEvent(env.DB, id, 'failed', message),
    ]);
    await emitEmail(env, 'email.failed', row, { failed: { reason: message } });
    return 'done';
  }
}
