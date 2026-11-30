// Projects (E03-01): dashboard /api/projects and the public Resend-style /projects.
import { Hono } from 'hono';
import type { Project } from '../../../web/src/lib/types';
import { type AppEnv, body, fail, newId, notFound, now } from '../lib/app';
import { requireKey } from './keys';

interface ProjectRow {
  id: string;
  name: string;
  paused: number;
  daily_limit: number | null;
  created_at: string;
  domain: string | null;
  keys: number;
  sent30d: number;
}

interface ProjectRecord {
  id: string;
  name: string;
  paused: boolean;
  dailyLimit: number | null;
  createdAt: string;
  domains: string[];
  keys: number;
  sent30d: number;
}

/** One row per domain, so dashboard and public share a single query and one grouping step. */
const SELECT_PROJECTS = `SELECT p.id, p.name, p.paused, p.daily_limit, p.created_at, d.name AS domain,
  (SELECT COUNT(*) FROM api_keys WHERE domain IN (SELECT name FROM domains WHERE project_id = p.id)) AS keys,
  (SELECT COUNT(*) FROM emails e WHERE e.project_id = p.id AND e.test = 0
    AND e.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')) AS sent30d
FROM projects p LEFT JOIN domains d ON d.project_id = p.id`;

function toRecords(rows: ProjectRow[]): ProjectRecord[] {
  const records = new Map<string, ProjectRecord>();
  for (const row of rows) {
    let record = records.get(row.id);
    if (!record) {
      record = {
        id: row.id,
        name: row.name,
        paused: row.paused === 1,
        dailyLimit: row.daily_limit,
        createdAt: row.created_at,
        domains: [],
        keys: row.keys,
        sent30d: row.sent30d,
      };
      records.set(row.id, record);
    }
    if (row.domain !== null) record.domains.push(row.domain);
  }
  return [...records.values()];
}

async function listProjects(db: D1Database, order: 'name' | 'created'): Promise<ProjectRecord[]> {
  const sort = order === 'name' ? 'p.name' : 'p.created_at';
  const { results } = await db
    .prepare(`${SELECT_PROJECTS} ORDER BY ${sort}, d.name`)
    .all<ProjectRow>();
  return toRecords(results);
}

async function getProject(db: D1Database, id: string): Promise<ProjectRecord | null> {
  const { results } = await db
    .prepare(`${SELECT_PROJECTS} WHERE p.id = ? ORDER BY d.name`)
    .bind(id)
    .all<ProjectRow>();
  return toRecords(results)[0] ?? null;
}

const toPublic = (p: ProjectRecord) => ({
  object: 'project',
  id: p.id,
  name: p.name,
  domains: p.domains,
  paused: p.paused,
  daily_limit: p.dailyLimit,
  created_at: p.createdAt,
});

const toDashboard = (p: ProjectRecord): Project => ({
  id: p.id,
  name: p.name,
  domain: p.domains[0] ?? '',
  domains: p.domains,
  paused: p.paused,
  dailyLimit: p.dailyLimit,
  keys: p.keys,
  sent30d: p.sent30d,
});

export const HOSTNAME = /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

function parseName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 100) fail(422, 'validation_error', 'name must be 1–100 characters');
  return name;
}

function parsePaused(value: unknown): boolean {
  if (typeof value !== 'boolean') fail(422, 'validation_error', 'paused must be a boolean');
  return value;
}

function parseDailyLimit(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    fail(422, 'validation_error', 'daily_limit must be a positive integer or null');
  return value;
}

function parseDomains(value: unknown): string[] {
  if (!Array.isArray(value)) fail(422, 'validation_error', 'domains must be an array of hostnames');
  const names = value.map((d) => (typeof d === 'string' ? d.trim().toLowerCase() : ''));
  for (const name of names)
    if (!HOSTNAME.test(name))
      fail(422, 'validation_error', `${name || 'domain'} is not a hostname`);
  return [...new Set(names)];
}

async function assertNameFree(db: D1Database, name: string, owner: string | null): Promise<void> {
  const row = await db
    .prepare(`SELECT id FROM projects WHERE name = ?${owner === null ? '' : ' AND id <> ?'}`)
    .bind(name, ...(owner === null ? [] : [owner]))
    .first();
  if (row) fail(409, 'project_exists', `Project ${name} already exists`);
}

async function assertDomainsFree(
  db: D1Database,
  domains: string[],
  owner: string | null,
): Promise<void> {
  if (!domains.length) return;
  const placeholders = domains.map(() => '?').join(', ');
  const suffix = owner === null ? '' : ' AND project_id <> ?';
  const { results } = await db
    .prepare(`SELECT name FROM domains WHERE name IN (${placeholders})${suffix}`)
    .bind(...domains, ...(owner === null ? [] : [owner]))
    .all<{ name: string }>();
  const taken = results[0];
  if (taken) fail(409, 'domain_taken', `Domain ${taken.name} is already in use`);
}

/** Dashboard: /api/projects, shapes from apps/web/src/lib/types.ts. Same rules as the public API. */
export const dashboardProjects = new Hono<AppEnv>()
  .get('/', async (c) => c.json((await listProjects(c.env.DB, 'name')).map(toDashboard)))
  .post('/', async (c) => {
    const b = await body<{ name: string; dailyLimit: number | null }>(c);
    const name = parseName(b.name);
    const dailyLimit = b.dailyLimit === undefined ? null : parseDailyLimit(b.dailyLimit);
    await assertNameFree(c.env.DB, name, null);
    const id = newId();
    await c.env.DB.prepare(
      'INSERT INTO projects (id, name, paused, daily_limit, created_at) VALUES (?, ?, 0, ?, ?)',
    )
      .bind(id, name, dailyLimit, now())
      .run();
    const project = (await getProject(c.env.DB, id)) ?? notFound('Project');
    return c.json(toDashboard(project), 201);
  })
  .patch('/:id', async (c) => {
    const id = c.req.param('id');
    const b = await body<{ name: string; paused: boolean; dailyLimit: number | null }>(c);
    const current = (await getProject(c.env.DB, id)) ?? notFound('Project');
    const name = b.name === undefined ? current.name : parseName(b.name);
    const paused = b.paused === undefined ? current.paused : parsePaused(b.paused);
    const dailyLimit =
      b.dailyLimit === undefined ? current.dailyLimit : parseDailyLimit(b.dailyLimit);
    if (name !== current.name) await assertNameFree(c.env.DB, name, id);
    await c.env.DB.prepare('UPDATE projects SET name = ?, paused = ?, daily_limit = ? WHERE id = ?')
      .bind(name, paused ? 1 : 0, dailyLimit, id)
      .run();
    return c.json(toDashboard({ ...current, name, paused, dailyLimit }));
  })
  .delete('/:id', async (c) => {
    const project = (await getProject(c.env.DB, c.req.param('id'))) ?? notFound('Project');
    // Deleting here would cascade to domains whose Cloudflare sending stays on: remove those first.
    if (project.domains.length)
      fail(
        409,
        'project_has_domains',
        `Move or delete ${project.domains.join(', ')} before deleting ${project.name}`,
      );
    await c.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(project.id).run();
    return c.body(null, 204);
  });

/** Public: Resend-style /projects, full-access keys only. */
export const publicProjects = new Hono<AppEnv>()
  .use(requireKey('full'))
  .post('/', async (c) => {
    const b = await body<{ name: string; domains: string[]; daily_limit: number | null }>(c);
    const name = parseName(b.name);
    const domains = b.domains === undefined ? [] : parseDomains(b.domains);
    const dailyLimit = b.daily_limit === undefined ? null : parseDailyLimit(b.daily_limit);
    await assertNameFree(c.env.DB, name, null);
    await assertDomainsFree(c.env.DB, domains, null);
    const id = newId();
    const createdAt = now();
    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO projects (id, name, paused, daily_limit, created_at) VALUES (?, ?, 0, ?, ?)',
      ).bind(id, name, dailyLimit, createdAt),
      ...domains.map((domain) =>
        c.env.DB.prepare(
          'INSERT INTO domains (name, project_id, status, created_at) VALUES (?, ?, ?, ?)',
        ).bind(domain, id, 'pending', createdAt),
      ),
    ]);
    const project = (await getProject(c.env.DB, id)) ?? notFound('Project');
    return c.json(toPublic(project), 201);
  })
  .get('/', async (c) =>
    c.json({
      object: 'list',
      has_more: false,
      data: (await listProjects(c.env.DB, 'created')).map(toPublic),
    }),
  )
  .get('/:id', async (c) => {
    const project = (await getProject(c.env.DB, c.req.param('id'))) ?? notFound('Project');
    return c.json(toPublic(project));
  })
  .patch('/:id', async (c) => {
    const id = c.req.param('id');
    const b = await body<{
      name: string;
      paused: boolean;
      daily_limit: number | null;
      domains: string[];
    }>(c);
    const current = (await getProject(c.env.DB, id)) ?? notFound('Project');
    const name = b.name === undefined ? current.name : parseName(b.name);
    const paused = b.paused === undefined ? current.paused : parsePaused(b.paused);
    const dailyLimit =
      b.daily_limit === undefined ? current.dailyLimit : parseDailyLimit(b.daily_limit);
    const domains = b.domains === undefined ? current.domains : parseDomains(b.domains);
    if (name !== current.name) await assertNameFree(c.env.DB, name, id);
    if (b.domains !== undefined) await assertDomainsFree(c.env.DB, domains, id);
    const removed = current.domains.filter((domain) => !domains.includes(domain));
    const added = domains.filter((domain) => !current.domains.includes(domain));
    const createdAt = now();
    await c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE projects SET name = ?, paused = ?, daily_limit = ? WHERE id = ?',
      ).bind(name, paused ? 1 : 0, dailyLimit, id),
      ...removed.map((domain) =>
        c.env.DB.prepare('DELETE FROM domains WHERE name = ?').bind(domain),
      ),
      ...added.map((domain) =>
        c.env.DB.prepare(
          'INSERT INTO domains (name, project_id, status, created_at) VALUES (?, ?, ?, ?)',
        ).bind(domain, id, 'pending', createdAt),
      ),
    ]);
    const project = (await getProject(c.env.DB, id)) ?? notFound('Project');
    return c.json(toPublic(project));
  })
  .delete('/:id', async (c) => {
    const id = c.req.param('id');
    const { meta } = await c.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
    if (!meta.changes) notFound('Project');
    return c.json({ object: 'project', id, deleted: true });
  });
