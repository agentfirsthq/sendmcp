// Resend's /domains over the dashboard's /domains routes, run in-process so both share one code
// path. A domain's id is its name, as in the domain webhooks.
import { Hono } from 'hono';
import type { DnsRecord, Domain, DomainDetail } from '../../../web/src/lib/types';
import { type AppEnv, body, type Ctx, fail } from '../lib/app';
import { requireKey } from './keys';

// Cloudflare Email Service sends from its own network, with no regions to pick.
const REGION = 'global';

/** Calls the owner's route and returns its JSON, or the error response to pass through. */
async function call<T>(
  c: Ctx,
  dashboard: Hono<AppEnv>,
  method: string,
  path: string,
  data?: unknown,
) {
  const res = await dashboard.request(
    `${new URL(c.req.url).origin}${path}`,
    data === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) },
    c.env,
  );
  return res.ok ? { data: (res.status === 204 ? null : await res.json()) as T } : { error: res };
}

const capabilities = (d: Domain) => ({
  sending: 'enabled',
  receiving: d.inbound ? 'enabled' : 'disabled',
});

/** Resend's record: the MX priority apart from its host, and SPF for the return path rows. */
function record(r: DnsRecord) {
  const [priority, host] = r.type === 'MX' ? r.content.split(' ') : [];
  return {
    record: r.label === 'Return path MX' ? 'SPF' : r.label,
    name: r.name,
    type: r.type,
    ttl: 'Auto',
    status: r.status === 'verified' ? 'verified' : 'pending',
    value: host ?? r.content,
    ...(priority && { priority: Number(priority) }),
  };
}

const detail = (d: DomainDetail) => ({
  object: 'domain',
  id: d.name,
  name: d.name,
  status: d.status,
  created_at: d.createdAt,
  region: REGION,
  open_tracking: d.openTracking,
  click_tracking: d.clickTracking,
  tls: d.tls,
  capabilities: capabilities(d),
  records: d.records.map(record),
});

/** Resend's tracking and tls fields as the dashboard's PATCH body, or null when none is set. */
function settings(b: { open_tracking?: unknown; click_tracking?: unknown; tls?: unknown }) {
  if (b.tls !== undefined && b.tls !== 'opportunistic')
    fail(
      422,
      'validation_error',
      'tls: Cloudflare Email Service sends with opportunistic TLS only',
    );
  const patch = { openTracking: b.open_tracking, clickTracking: b.click_tracking };
  return patch.openTracking === undefined && patch.clickTracking === undefined ? null : patch;
}

const path = (c: Ctx) => `/domains/${encodeURIComponent(c.req.param('id') ?? '')}`;

/** Public: Resend's /domains, for full access keys. */
export const publicDomains = (dashboard: Hono<AppEnv>) =>
  new Hono<AppEnv>()
    .use(requireKey('full'))
    .post('/', async (c) => {
      const b = await body<{ name: string; open_tracking: boolean; click_tracking: boolean }>(c);
      const patch = settings(b);
      const made = await call<DomainDetail>(c, dashboard, 'POST', '/domains', { name: b.name });
      if (made.error) return made.error;
      let d = made.data;
      if (patch) {
        const set = await call<DomainDetail>(c, dashboard, 'PATCH', `/domains/${d.name}`, patch);
        if (set.error) return set.error;
        d = set.data;
      }
      const { object: _, ...created } = detail(d);
      return c.json(created, 201);
    })
    .get('/', async (c) => {
      const r = await call<Domain[]>(c, dashboard, 'GET', '/domains');
      if (r.error) return r.error;
      // note: a handful of domains per install, so one page; Resend's cursors join if that changes.
      const data = r.data.map((d) => ({
        id: d.name,
        name: d.name,
        status: d.status,
        created_at: d.createdAt,
        region: REGION,
        capabilities: capabilities(d),
      }));
      return c.json({ object: 'list', has_more: false, data });
    })
    .get('/:id', async (c) => {
      const r = await call<DomainDetail>(c, dashboard, 'GET', path(c));
      return r.error ?? c.json(detail(r.data));
    })
    .patch('/:id', async (c) => {
      const patch = settings(await body(c));
      // Nothing to change still answers like Resend, once the domain is known to exist.
      const r = await call<DomainDetail>(
        c,
        dashboard,
        patch ? 'PATCH' : 'GET',
        path(c),
        patch ?? undefined,
      );
      return r.error ?? c.json({ object: 'domain', id: r.data.name });
    })
    .post('/:id/verify', async (c) => {
      const r = await call<DomainDetail>(c, dashboard, 'POST', `${path(c)}/verify`);
      return r.error ?? c.json({ object: 'domain', id: r.data.name });
    })
    .delete('/:id', async (c) => {
      const r = await call<null>(c, dashboard, 'DELETE', path(c));
      return r.error ?? c.json({ object: 'domain', id: c.req.param('id'), deleted: true });
    });
