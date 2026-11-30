// Webhooks: Resend's event names and payloads, signed the way Svix signs them, so the
// Resend and Svix verify helpers work unchanged. Each event becomes one delivery row per matching
// webhook and one queue message; the queue consumer posts it and retries with backoff.

import { WEBHOOK_EVENTS } from '../../../web/src/lib/types';
import { type EmailRow, parse } from '../emails/store';
import { daysAgo, fromBase64, now, toBase64 } from '../lib/app';
import { getConfig } from '../lib/config';

export { WEBHOOK_EVENTS };
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookMessage {
  kind: 'webhook';
  id: string;
}

/** whsec_ and 24 random bytes in base64, the Svix secret format. */
export const newSecret = () => `whsec_${toBase64(crypto.getRandomValues(new Uint8Array(24)))}`;

/** Svix's v1 signature: base64 HMAC-SHA256 of `id.timestamp.body`, keyed by the decoded secret. */
export async function sign(secret: string, id: string, timestamp: number, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    fromBase64(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${body}`),
  );
  return `v1,${toBase64(new Uint8Array(mac))}`;
}

/**
 * Queues `type` for every enabled webhook that wants it and covers `domain`. `data` is built only
 * when one does. A webhook problem never fails the send or receive that raised the event.
 */
export async function emit(
  env: Env,
  type: WebhookEvent,
  domain: string,
  subjectId: string | null,
  data: () => object | Promise<object>,
) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id FROM webhooks WHERE status = 'enabled' AND (domain IS NULL OR domain = ?)
         AND EXISTS (SELECT 1 FROM json_each(webhooks.events) WHERE value = ?)`,
    )
      .bind(domain, type)
      .all<{ id: string }>();
    if (!results.length) return;
    const at = now();
    const payload = JSON.stringify({ type, created_at: at, data: await data() });
    const days = Number((await getConfig(env.DB)).log_retention_days ?? 30);
    const ids = results.map(() => `msg_${crypto.randomUUID().replaceAll('-', '')}`);
    await env.DB.batch([
      ...results.map((w, i) =>
        env.DB.prepare(
          `INSERT INTO webhook_deliveries (id, webhook_id, event, subject_id, payload, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(ids[i], w.id, type, subjectId, payload, at, at),
      ),
      env.DB.prepare('DELETE FROM webhook_deliveries WHERE created_at < ?').bind(daysAgo(days)),
    ]);
    await env.EVENTS.sendBatch(
      ids.map((id) => ({ body: { kind: 'webhook', id } satisfies WebhookMessage })),
    );
  } catch (err) {
    console.error('webhook emit', type, err);
  }
}

/** Resend's `data` for email events; tags become an object like Resend sends them. */
const emailData = (r: EmailRow) => ({
  email_id: r.id,
  from: r.from_addr,
  to: parse(r.to_addrs),
  subject: r.subject,
  created_at: r.created_at,
  tags: Object.fromEntries(
    (JSON.parse(r.tags) as { name: string; value?: string }[]).map((t) => [t.name, t.value ?? '']),
  ),
});

/** Emits an email event for a stored email row, with optional extra fields (bounce, failed). */
export const emitEmail = (env: Env, type: WebhookEvent, r: EmailRow, extra: object = {}) =>
  emit(env, type, r.domain, r.id, () => ({ ...emailData(r), ...extra }));

/** Seconds to wait before attempts 2 to 6; the sixth attempt is the last (max_retries 5). */
const RETRY_DELAYS = [5, 300, 1800, 7200, 18000];

/** Posts one delivery. Returns the delay before the next attempt, or null when it is settled. */
export async function deliverWebhook(env: Env, id: string, attempt: number) {
  const row = await env.DB.prepare(
    `SELECT d.payload, d.status, w.endpoint, w.secret, w.status AS enabled
       FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE d.id = ?`,
  )
    .bind(id)
    .first<{
      payload: string;
      status: string;
      endpoint: string;
      secret: string;
      enabled: string;
    }>();
  if (row?.enabled !== 'enabled' || row.status === 'delivered') return null;
  const timestamp = Math.floor(Date.now() / 1000);
  let status: number | null = null;
  let response: string;
  try {
    const res = await fetch(row.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'sendmcp-webhooks',
        'svix-id': id,
        'svix-timestamp': String(timestamp),
        'svix-signature': await sign(row.secret, id, timestamp, row.payload),
      },
      body: row.payload,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    response = (await res.text()).slice(0, 2000);
  } catch (err) {
    response = err instanceof Error ? err.message : String(err);
  }
  const ok = status !== null && status >= 200 && status < 300;
  const delay = ok ? undefined : RETRY_DELAYS[attempt - 1];
  await env.DB.prepare(
    `UPDATE webhook_deliveries SET status = ?, attempts = attempts + 1, response_status = ?,
       response_body = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      ok ? 'delivered' : delay === undefined ? 'failed' : 'pending',
      status,
      response,
      now(),
      id,
    )
    .run();
  return delay ?? null;
}
