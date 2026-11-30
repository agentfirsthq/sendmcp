// Send API: validates a Resend-shaped request, stores the body in R2 at
// emails/<id>.json and the row in D1, then queues delivery.
import { fail, newId, now, startOfDay } from '../lib/app';
import { applyTemplate } from '../templates/store';
import { emitEmail } from '../webhooks/emit';
import { parseScheduledAt, TEST_EVENTS } from './schedule';
import { countSent, getEmailRow } from './store';

/** Who sends: an API key, or an MCP agent limited to some projects. */
export interface Sender {
  keyId: string | null;
  keyName: string;
  test: boolean;
  /** a sending key limited to one domain */
  domain: string | null;
  /** project ids an agent may send from; null means every project */
  projects: string[] | null;
}

interface Attachment {
  filename: string;
  /** base64 */
  content: string;
  contentType: string;
  contentId?: string;
}

/** What the queue consumer hands to the binding, stored in R2. */
export interface Payload {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: Attachment[];
}

export type SendMessage = { kind: 'send'; id: string };

const ADDRESS = /^[^\s@<>]+@([^\s@<>]+\.[^\s@<>]+)$/;
const MAX_RECIPIENTS = 50;
/** Base64 characters, about 25 MB decoded. */
const MAX_ATTACHMENTS = 34_000_000;

/** `a@b.c` or `Name <a@b.c>` → the bare address, or null. */
function addressOf(value: string): string | null {
  const bare = value.trim().match(/<([^<>]+)>$/)?.[1] ?? value.trim();
  return ADDRESS.test(bare) ? bare.toLowerCase() : null;
}

function addressList(value: unknown, field: string, required = false): string[] {
  if (value === undefined || value === null) {
    if (required) fail(422, 'missing_required_field', `Missing \`${field}\` field.`);
    return [];
  }
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list) || list.some((v) => typeof v !== 'string' || !addressOf(v)))
    fail(422, 'validation_error', `Invalid \`${field}\` field. Use "a@b.c" or "Name <a@b.c>".`);
  if (required && list.length === 0)
    fail(422, 'missing_required_field', `Missing \`${field}\` field.`);
  return list as string[];
}

const optionalString = (value: unknown, field: string) => {
  if (value !== undefined && value !== null && typeof value !== 'string')
    fail(422, 'validation_error', `\`${field}\` must be a string`);
  return (value as string | null | undefined) ?? undefined;
};

function parseHeaders(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.values(value).some((v) => typeof v !== 'string')
  )
    fail(422, 'validation_error', '`headers` must be an object of strings');
  return value as Record<string, string>;
}

function parseTags(value: unknown): { name: string; value: string }[] {
  if (value === undefined || value === null) return [];
  const ok =
    Array.isArray(value) &&
    value.every(
      (t) =>
        typeof t?.name === 'string' &&
        /^[\w-]{1,256}$/.test(t.name) &&
        (t.value === undefined || (typeof t.value === 'string' && /^[\w-]{0,256}$/.test(t.value))),
    );
  if (!ok)
    fail(
      422,
      'validation_error',
      '`tags` must be [{ name, value }] with ASCII letters, numbers, _ or - only',
    );
  return (value as { name: string; value?: string }[]).map((t) => ({
    name: t.name,
    value: t.value ?? '',
  }));
}

function parseAttachments(value: unknown): Attachment[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) fail(422, 'validation_error', '`attachments` must be an array');
  let size = 0;
  const out = value.map((a, i): Attachment => {
    if (a?.path !== undefined)
      fail(422, 'validation_error', `attachments[${i}].path is not supported yet: send content`);
    if (typeof a?.content !== 'string' || typeof a?.filename !== 'string')
      fail(422, 'validation_error', `attachments[${i}] needs filename and base64 content`);
    size += a.content.length;
    return {
      filename: a.filename,
      content: a.content,
      contentType: typeof a.content_type === 'string' ? a.content_type : 'application/octet-stream',
      ...(typeof a.content_id === 'string' && { contentId: a.content_id }),
    };
  });
  if (size > MAX_ATTACHMENTS) fail(422, 'validation_error', 'Attachments exceed 25 MB in total');
  return out;
}

/** A validated email, ready to store. */
export interface Prepared {
  payload: Payload;
  tags: { name: string; value: string }[];
  scheduledAt: string | null;
  domain: { name: string; project_id: string };
}

/** Validates a Resend-shaped request (a template is rendered first) and checks its domain. */
export async function prepareEmail(
  env: Env,
  sender: Sender,
  raw: Record<string, unknown>,
): Promise<Prepared> {
  const input = await applyTemplate(env.DB, raw);
  const scheduledAt = input.scheduled_at == null ? null : parseScheduledAt(input.scheduled_at);
  const from = optionalString(input.from, 'from');
  if (!from) fail(422, 'missing_required_field', 'Missing `from` field.');
  const fromAddress = addressOf(from);
  if (!fromAddress) fail(422, 'validation_error', 'Invalid `from` field. Use "Name <a@b.c>".');
  const to = addressList(input.to, 'to', true);
  const cc = addressList(input.cc, 'cc');
  const bcc = addressList(input.bcc, 'bcc');
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS)
    fail(422, 'validation_error', `At most ${MAX_RECIPIENTS} recipients per email`);
  const subject = optionalString(input.subject, 'subject');
  if (!subject) fail(422, 'missing_required_field', 'Missing `subject` field.');
  const html = optionalString(input.html, 'html');
  const text = optionalString(input.text, 'text');
  if (input.react !== undefined)
    fail(422, 'validation_error', '`react` needs the Resend Node SDK to render it to html first');
  if (!html && !text) fail(422, 'missing_required_field', 'Missing `html` or `text` field.');
  const payload: Payload = {
    from,
    to,
    cc,
    bcc,
    replyTo: addressList(input.reply_to ?? input.replyTo, 'reply_to'),
    subject,
    ...(html && { html }),
    ...(text && { text }),
  };
  const headers = parseHeaders(input.headers);
  if (headers) payload.headers = headers;
  const attachments = parseAttachments(input.attachments);
  if (attachments) payload.attachments = attachments;
  const tags = parseTags(input.tags);

  const domainName = fromAddress.split('@')[1] as string;
  const domain = await env.DB.prepare(
    `SELECT d.name, d.status, d.project_id, p.paused, p.daily_limit
       FROM domains d JOIN projects p ON p.id = d.project_id WHERE d.name = ?`,
  )
    .bind(domainName)
    .first<{
      name: string;
      status: string;
      project_id: string;
      paused: number;
      daily_limit: number | null;
    }>();
  if (!domain || (sender.projects && !sender.projects.includes(domain.project_id)))
    fail(
      403,
      'validation_error',
      `The ${domainName} domain is not added. Add it in Domains, then send from it.`,
    );
  if (sender.domain && sender.domain !== domain.name)
    fail(403, 'validation_error', `This API key can only send from ${sender.domain}`);
  if (!sender.test && domain.status !== 'verified')
    fail(
      403,
      'validation_error',
      `The ${domainName} domain is not verified. Finish its DNS records in Domains.`,
    );
  if (domain.paused)
    fail(403, 'project_paused', 'This project is paused. Resume it in Settings › Projects.');
  if (domain.daily_limit !== null) {
    if (
      !sender.test &&
      (await countSent(env.DB, startOfDay(), domain.project_id)) >= domain.daily_limit
    )
      fail(
        429,
        'daily_quota_exceeded',
        `This project reached its daily limit of ${domain.daily_limit} emails`,
      );
  }
  return { payload, tags, scheduledAt, domain };
}

/** Records a prepared email and queues delivery. Returns the email id. */
export async function storeEmail(env: Env, sender: Sender, p: Prepared) {
  const { payload, tags, scheduledAt, domain } = p;
  const id = newId();
  const at = now();
  await env.BLOBS.put(`emails/${id}.json`, JSON.stringify(payload));
  const events = scheduledAt
    ? [['scheduled', `For ${scheduledAt}`]]
    : sender.test
      ? TEST_EVENTS
      : [['queued', null]];
  const status = scheduledAt ? 'scheduled' : sender.test ? 'delivered' : 'queued';
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO emails (id, project_id, domain, key_id, key_name, from_addr, to_addrs, cc_addrs,
         bcc_addrs, reply_to, subject, tags, status, test, scheduled_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      domain.project_id,
      domain.name,
      sender.keyId,
      sender.keyName,
      payload.from,
      JSON.stringify(payload.to),
      JSON.stringify(payload.cc),
      JSON.stringify(payload.bcc),
      JSON.stringify(payload.replyTo),
      payload.subject,
      JSON.stringify(tags),
      status,
      sender.test ? 1 : 0,
      scheduledAt,
      at,
    ),
    ...events.map(([type, detail]) =>
      env.DB.prepare(
        'INSERT INTO email_events (email_id, type, detail, at) VALUES (?, ?, ?, ?)',
      ).bind(id, type, detail, at),
    ),
  ]);
  if (status === 'queued') await env.EVENTS.send({ kind: 'send', id } satisfies SendMessage);
  else {
    // Test keys deliver at once; scheduled emails say so. Queued ones emit from the queue.
    const row = await getEmailRow(env.DB, id);
    if (row)
      for (const type of scheduledAt
        ? (['email.scheduled'] as const)
        : (['email.sent', 'email.delivered'] as const))
        await emitEmail(env, type, row);
  }
  return id;
}

/** Validates a Resend-shaped request, records it and queues delivery. Returns the email id. */
export const sendEmail = async (env: Env, sender: Sender, input: Record<string, unknown>) =>
  storeEmail(env, sender, await prepareEmail(env, sender, input));
