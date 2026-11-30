// Resend's /templates and the dashboard's /api/templates over the same store.
import { Hono } from 'hono';
import type { Template, TemplateDetail } from '../../../web/src/lib/types';
import { requireKey } from '../api/keys';
import { type AppEnv, body } from '../lib/app';
import {
  type Content,
  deleteTemplate,
  duplicateTemplate,
  getTemplate,
  insertTemplate,
  parseTemplate,
  publishTemplate,
  type TemplateRow,
  updateTemplate,
} from './store';

const status = (r: TemplateRow) => (r.published_at ? 'published' : 'draft');

/** Resend's template object: the draft's content with the publish state. */
function resendTemplate(r: TemplateRow) {
  const c = JSON.parse(r.draft) as Content;
  return {
    object: 'template',
    id: r.id,
    alias: r.alias,
    name: r.name,
    created_at: r.created_at,
    updated_at: r.updated_at,
    status: status(r),
    published_at: r.published_at,
    from: c.from,
    subject: c.subject,
    reply_to: c.reply_to,
    html: c.html,
    text: c.text,
    variables: c.variables,
    has_unpublished_versions: r.published !== null && r.published !== r.draft,
  };
}

const LIST = 'SELECT * FROM templates ORDER BY updated_at DESC';

/** Public: Resend's /templates, for full access keys. */
export const publicTemplates = new Hono<AppEnv>()
  .use(requireKey('full'))
  .post('/', async (c) => {
    const row = await insertTemplate(c.env.DB, parseTemplate(await body(c), true));
    return c.json({ id: row.id, object: 'template' }, 201);
  })
  .get('/', async (c) => {
    const { results } = await c.env.DB.prepare(LIST).all<TemplateRow>();
    // note: a few dozen templates per install, so one page; Resend's cursors join if that changes.
    const data = results.map((r) => {
      const { id, name, status, published_at, created_at, updated_at, alias } = resendTemplate(r);
      return { id, name, status, published_at, created_at, updated_at, alias };
    });
    return c.json({ object: 'list', has_more: false, data });
  })
  .get('/:id', async (c) => c.json(resendTemplate(await getTemplate(c.env.DB, c.req.param('id')))))
  .patch('/:id', async (c) => {
    const id = await updateTemplate(
      c.env.DB,
      c.req.param('id'),
      parseTemplate(await body(c), false),
    );
    return c.json({ object: 'template', id });
  })
  .post('/:id/publish', async (c) =>
    c.json({ object: 'template', id: await publishTemplate(c.env.DB, c.req.param('id')) }),
  )
  .post('/:id/duplicate', async (c) =>
    c.json({ object: 'template', id: await duplicateTemplate(c.env.DB, c.req.param('id')) }),
  )
  .delete('/:id', async (c) =>
    c.json({
      object: 'template',
      id: await deleteTemplate(c.env.DB, c.req.param('id')),
      deleted: true,
    }),
  );

const toTemplate = (r: TemplateRow): Template => ({
  id: r.id,
  name: r.name,
  alias: r.alias,
  status: status(r),
  publishedAt: r.published_at,
  unpublished: r.published !== r.draft,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function detail(db: D1Database, id: string): Promise<TemplateDetail> {
  const r = await getTemplate(db, id);
  const c = JSON.parse(r.draft) as Content;
  return {
    ...toTemplate(r),
    from: c.from,
    subject: c.subject,
    html: c.html,
    text: c.text,
    variables: c.variables.map(({ key, type, fallback_value }) => ({
      key,
      type,
      fallbackValue: fallback_value ?? null,
    })),
  };
}

/** Mounted at /api/templates, behind the owner check. */
export const dashboardTemplates = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { results } = await c.env.DB.prepare(LIST).all<TemplateRow>();
    return c.json(results.map(toTemplate));
  })
  .post('/', async (c) => {
    const row = await insertTemplate(c.env.DB, parseTemplate(await body(c), true));
    return c.json(await detail(c.env.DB, row.id), 201);
  })
  .get('/:id', async (c) => c.json(await detail(c.env.DB, c.req.param('id'))))
  .patch('/:id', async (c) => {
    const id = await updateTemplate(
      c.env.DB,
      c.req.param('id'),
      parseTemplate(await body(c), false),
    );
    return c.json(await detail(c.env.DB, id));
  })
  .post('/:id/publish', async (c) =>
    c.json(await detail(c.env.DB, await publishTemplate(c.env.DB, c.req.param('id')))),
  )
  .post('/:id/duplicate', async (c) =>
    c.json(await detail(c.env.DB, await duplicateTemplate(c.env.DB, c.req.param('id'))), 201),
  )
  .delete('/:id', async (c) => {
    await deleteTemplate(c.env.DB, c.req.param('id'));
    return c.body(null, 204);
  });
