// The Worker's email() handler (E09-02): Email Routing hands over each message sent to an
// inbound address. The raw .eml goes to R2, the parsed fields to D1.
import PostalMime, { type Address } from 'postal-mime';
import { newId, now } from '../lib/app';
import { emit } from '../webhooks/emit';

// note: D1 rows top out at 2 MB, so text and html are clipped here; the .eml in R2 stays whole.
const BODY_MAX = 256_000;

const clip = (s: string | undefined) => (s === undefined ? null : s.slice(0, BODY_MAX));

const formatAddress = (a: Address | undefined, fallback: string) =>
  a?.address ? (a.name ? `${a.name} <${a.address}>` : a.address) : fallback;

export const rawKey = (id: string) => `inbound/${id}.eml`;

/** Stores one received message. Unknown addresses are refused, so the sender gets a bounce. */
export async function receiveEmail(message: ForwardableEmailMessage, env: Env) {
  const to = message.to.toLowerCase();
  const route = await env.DB.prepare(
    'SELECT a.domain FROM inbound_addresses a JOIN domains d ON d.name = a.domain WHERE a.address = ? AND d.inbound IS NOT NULL',
  )
    .bind(to)
    .first<{ domain: string }>();
  if (!route) {
    message.setReject('Address not found');
    return;
  }
  const raw = await new Response(message.raw).arrayBuffer();
  const mail = await PostalMime.parse(raw);
  const id = newId();
  const receivedAt = now();
  await env.BLOBS.put(rawKey(id), raw, { httpMetadata: { contentType: 'message/rfc822' } });
  await env.DB.prepare(
    `INSERT INTO inbound (id, domain, from_addr, to_addr, subject, message_id, headers, text, html, size, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      route.domain,
      formatAddress(mail.from, message.from),
      to,
      mail.subject ?? '',
      mail.messageId ?? null,
      JSON.stringify(mail.headers.map((h) => ({ name: h.originalKey, value: h.value }))),
      clip(mail.text),
      clip(mail.html),
      message.rawSize,
      receivedAt,
    )
    .run();
  // Resend's email.received: metadata only; the body is read with GET /emails/receiving/:id.
  const list = (a: Address[] | undefined) =>
    (a ?? []).flatMap((x) => (x.address ? [x.address] : []));
  await emit(env, 'email.received', route.domain, id, () => ({
    email_id: id,
    created_at: receivedAt,
    from: formatAddress(mail.from, message.from),
    to: [to],
    cc: list(mail.cc),
    bcc: list(mail.bcc),
    message_id: mail.messageId ?? null,
    subject: mail.subject ?? '',
    attachments: mail.attachments.map((a, i) => ({
      id: `${id}-${i}`,
      filename: a.filename,
      content_type: a.mimeType,
      content_disposition: a.disposition,
      content_id: a.contentId ?? null,
    })),
  }));
}
