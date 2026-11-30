// Stored templates, shaped like Resend's: a draft that is edited and a published
// copy that sends. Variables are written {{{KEY}}} and filled from `template.variables` on send.
import { fail, newId, notFound, now } from '../lib/app';

interface Variable {
  key: string;
  type: 'string' | 'number';
  fallback_value?: string | number | null;
}

/** What a template holds; the draft and the published copy are both one of these. */
export interface Content {
  from: string | null;
  subject: string | null;
  reply_to: string[] | null;
  html: string;
  text: string | null;
  variables: Variable[];
}

export interface TemplateRow {
  id: string;
  name: string;
  alias: string | null;
  draft: string;
  published: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

const RESERVED = ['FIRST_NAME', 'LAST_NAME', 'EMAIL', 'RESEND_UNSUBSCRIBE_URL', 'contact', 'this'];
const PLACEHOLDER = /\{\{\{\s*([A-Za-z0-9_]+)\s*\}\}\}/g;

const str = (v: unknown, field: string) => {
  if (v !== undefined && v !== null && typeof v !== 'string')
    fail(422, 'validation_error', `\`${field}\` must be a string`);
  return (v as string | null | undefined) ?? null;
};

function parseVariables(v: unknown): Variable[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 50)
    fail(422, 'validation_error', '`variables` must be an array of at most 50');
  const keys = new Set<string>();
  return v.map((x, i) => {
    const key = x?.key;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_]{1,50}$/.test(key) || RESERVED.includes(key))
      fail(422, 'validation_error', `variables[${i}].key must be 1-50 letters, digits or _`);
    if (keys.has(key)) fail(422, 'validation_error', `variables[${i}].key repeats ${key}`);
    keys.add(key);
    if (x.type !== 'string' && x.type !== 'number')
      fail(422, 'validation_error', `variables[${i}].type is string or number`);
    const fallback = x.fallback_value ?? x.fallbackValue ?? null;
    if (fallback !== null && typeof fallback !== x.type)
      fail(422, 'validation_error', `variables[${i}].fallback_value must be a ${x.type}`);
    return { key, type: x.type, fallback_value: fallback };
  });
}

export interface TemplateInput {
  name?: string;
  alias?: string | null;
  content: Partial<Content>;
}

/** Checks the fields that are present; `create` makes name and html required. */
export function parseTemplate(b: Record<string, unknown>, create: boolean): TemplateInput {
  const out: TemplateInput = { content: {} };
  if (b.name !== undefined || create) {
    const name = str(b.name, 'name')?.trim();
    if (!name) fail(422, 'missing_required_field', 'Missing `name` field.');
    out.name = name;
  }
  if (b.alias !== undefined) {
    const alias = str(b.alias, 'alias');
    if (alias && !/^[\w-]{1,100}$/.test(alias))
      fail(422, 'validation_error', '`alias` may use letters, digits, _ and - only');
    out.alias = alias || null;
  }
  if (b.html !== undefined || create) {
    const html = str(b.html, 'html');
    if (!html) fail(422, 'missing_required_field', 'Missing `html` field.');
    out.content.html = html;
  }
  if (b.react !== undefined)
    fail(422, 'validation_error', '`react` needs the Resend Node SDK to render it to html first');
  for (const f of ['from', 'subject', 'text'] as const)
    if (b[f] !== undefined) out.content[f] = str(b[f], f);
  if (b.reply_to !== undefined) {
    const r = b.reply_to;
    if (
      r !== null &&
      typeof r !== 'string' &&
      !(Array.isArray(r) && r.every((x) => typeof x === 'string'))
    )
      fail(422, 'validation_error', '`reply_to` is an address or a list of them');
    out.content.reply_to = r === null ? null : typeof r === 'string' ? [r] : (r as string[]);
  }
  if (b.variables !== undefined) out.content.variables = parseVariables(b.variables);
  return out;
}

const EMPTY: Content = {
  from: null,
  subject: null,
  reply_to: null,
  html: '',
  text: null,
  variables: [],
};

/** Placeholders in the content that no variable declares. */
function undeclared(c: Content) {
  const declared = new Set(c.variables.map((v) => v.key));
  const used = [c.html, c.text ?? '', c.subject ?? ''].flatMap((s) =>
    [...s.matchAll(PLACEHOLDER)].map((m) => m[1] as string),
  );
  return [...new Set(used)].filter((k) => !declared.has(k));
}

const aliasTaken = () => fail(422, 'validation_error', 'Another template already uses this alias');

export async function insertTemplate(db: D1Database, input: TemplateInput) {
  const at = now();
  const row: TemplateRow = {
    id: newId(),
    name: input.name as string,
    alias: input.alias ?? null,
    draft: JSON.stringify({ ...EMPTY, ...input.content }),
    published: null,
    published_at: null,
    created_at: at,
    updated_at: at,
  };
  await db
    .prepare(
      'INSERT INTO templates (id, name, alias, draft, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(row.id, row.name, row.alias, row.draft, at, at)
    .run()
    .catch((e: Error) => (/UNIQUE/.test(e.message) ? aliasTaken() : Promise.reject(e)));
  return row;
}

/** By id or alias, as Resend looks templates up. */
export const getTemplate = async (db: D1Database, idOrAlias: string) =>
  (await db
    .prepare('SELECT * FROM templates WHERE id = ?1 OR alias = ?1')
    .bind(idOrAlias)
    .first<TemplateRow>()) ?? notFound('Template');

export async function updateTemplate(db: D1Database, idOrAlias: string, input: TemplateInput) {
  const row = await getTemplate(db, idOrAlias);
  const draft = JSON.stringify({ ...(JSON.parse(row.draft) as Content), ...input.content });
  await db
    .prepare('UPDATE templates SET name = ?, alias = ?, draft = ?, updated_at = ? WHERE id = ?')
    .bind(
      input.name ?? row.name,
      input.alias === undefined ? row.alias : input.alias,
      draft,
      now(),
      row.id,
    )
    .run()
    .catch((e: Error) => (/UNIQUE/.test(e.message) ? aliasTaken() : Promise.reject(e)));
  return row.id;
}

/** Copies the draft to the published copy, which is what sends. */
export async function publishTemplate(db: D1Database, idOrAlias: string) {
  const row = await getTemplate(db, idOrAlias);
  const missing = undeclared(JSON.parse(row.draft));
  if (missing.length)
    fail(
      422,
      'validation_error',
      `Declare these variables before publishing: ${missing.join(', ')}`,
    );
  const at = now();
  await db
    .prepare(
      'UPDATE templates SET published = draft, published_at = ?, updated_at = ? WHERE id = ?',
    )
    .bind(at, at, row.id)
    .run();
  return row.id;
}

export async function duplicateTemplate(db: D1Database, idOrAlias: string) {
  const row = await getTemplate(db, idOrAlias);
  return (await insertTemplate(db, { name: `${row.name} (copy)`, content: JSON.parse(row.draft) }))
    .id;
}

export async function deleteTemplate(db: D1Database, idOrAlias: string) {
  const row = await getTemplate(db, idOrAlias);
  await db.prepare('DELETE FROM templates WHERE id = ?').bind(row.id).run();
  return row.id;
}

/**
 * Turns `template: { id, variables }` into from, subject, reply_to, html and text. The request's
 * from, subject and reply_to win over the template's; every placeholder needs a value or fallback.
 */
export async function applyTemplate(
  db: D1Database,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (input.template === undefined || input.template === null) return input;
  const t = input.template as { id?: unknown; variables?: unknown };
  if (typeof t !== 'object' || typeof t.id !== 'string')
    fail(422, 'validation_error', '`template.id` is a template id or alias');
  if (input.html !== undefined || input.text !== undefined || input.react !== undefined)
    fail(422, 'validation_error', 'Send `template` or `html`/`text`, not both');
  const vars = t.variables ?? {};
  if (typeof vars !== 'object' || Array.isArray(vars))
    fail(422, 'validation_error', '`template.variables` is an object of strings and numbers');
  const row = await getTemplate(db, t.id);
  if (!row.published)
    fail(422, 'validation_error', `Template ${row.name} is not published. Publish it first.`);
  const c = JSON.parse(row.published) as Content;
  const values = new Map<string, string>();
  for (const v of c.variables) {
    const given = (vars as Record<string, unknown>)[v.key];
    const value = given ?? v.fallback_value;
    if (value !== null && value !== undefined) values.set(v.key, String(value));
  }
  const missing = new Set<string>();
  const fill = (s: string) =>
    s.replace(PLACEHOLDER, (_, key: string) => {
      const v = values.get(key);
      if (v === undefined) missing.add(key);
      return v ?? '';
    });
  const out = {
    ...input,
    from: input.from ?? c.from,
    subject: fill((input.subject as string | undefined) ?? c.subject ?? ''),
    reply_to: input.reply_to ?? input.replyTo ?? c.reply_to,
    html: fill(c.html),
    ...(c.text && { text: fill(c.text) }),
  };
  if (missing.size)
    fail(422, 'validation_error', `Missing template variables: ${[...missing].join(', ')}`);
  return out;
}
