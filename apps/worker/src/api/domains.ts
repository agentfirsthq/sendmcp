// Sending domains: Cloudflare Email Sending subdomains, their DNS records and the
// delivery event subscription.
import { Hono } from 'hono';
import type { DailyStat, DnsRecord, Domain, DomainDetail } from '../../../web/src/lib/types';
import { sendEmail } from '../emails/send';
import {
  addAddress,
  disableInbound,
  enableInbound,
  inboundAddress,
  inboundAddresses,
  removeAddress,
  scriptName,
} from '../inbound/routing';
import { type AppEnv, body, daysAgo, fail, newId, notFound, now } from '../lib/app';
import { accountId, CfError, cf } from '../lib/cf';
import { setConfig } from '../lib/config';
import { emit } from '../webhooks/emit';
import { receivingWebhook } from '../webhooks/routes';
import { HOSTNAME } from './projects';

interface DomainRow {
  name: string;
  project: string;
  project_id: string;
  status: Domain['status'];
  created_at: string;
  paused: number;
  zone_id: string | null;
  zone_name: string | null;
  sending_tag: string | null;
  inbound: string | null;
  open_tracking: number;
  click_tracking: number;
  sent30d: number;
}

const DOMAIN_SELECT = `SELECT d.name, p.name AS project, d.project_id, d.status, d.created_at, p.paused,
  d.zone_id, d.zone_name, d.sending_tag, d.inbound, d.open_tracking, d.click_tracking,
  (SELECT COUNT(*) FROM emails e WHERE e.domain = d.name AND e.test = 0
    AND e.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')) AS sent30d
  FROM domains d JOIN projects p ON p.id = d.project_id`;

const toDomain = (r: DomainRow): Domain => ({
  name: r.name,
  project: r.project,
  projectId: r.project_id,
  status: r.status,
  inbound: r.inbound,
  sent30d: r.sent30d,
  bounceRate: null,
  createdAt: r.created_at,
});

/** Resend's `data` for domain events. */
const emitDomain = (
  env: Env,
  type: 'domain.created' | 'domain.updated' | 'domain.deleted',
  r: DomainRow,
) =>
  emit(env, type, r.name, null, () => ({
    id: r.name,
    name: r.name,
    status: r.status,
    created_at: r.created_at,
  }));

/** Fallback for domains added before the zone was stored: last two labels. */
const zoneOf = (name: string) => name.split('.').slice(-2).join('.');

/** The account zone that holds `name`: tries `a.b.c`, then `b.c`. */
async function findZone(env: Env, name: string): Promise<{ id: string; name: string } | null> {
  const account = await accountId(env);
  const labels = name.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    const zones = await cf<{ id: string; name: string }[]>(
      env,
      `/zones?name=${encodeURIComponent(candidate)}&account.id=${account}`,
    );
    if (zones[0]) return zones[0];
  }
  return null;
}

/** Every zone name in the account, for the Add domain picker. */
async function listZones(env: Env): Promise<string[]> {
  const account = await accountId(env);
  const names: string[] = [];
  for (let page = 1; ; page++) {
    const zones = await cf<{ name: string }[]>(
      env,
      `/zones?account.id=${account}&per_page=50&page=${page}`,
    );
    names.push(...zones.map((z) => z.name));
    if (zones.length < 50) return names.sort();
  }
}

interface SendingSubdomain {
  tag: string;
  name: string;
  enabled: boolean;
}

/** Cloudflare's expected records for the sending subdomain, labelled for the table. */
async function sendingRecords(env: Env, row: DomainRow): Promise<DnsRecord[]> {
  if (!row.zone_id || !row.sending_tag) return [];
  const records = await cf<{ type?: string; name?: string; content?: string; priority?: number }[]>(
    env,
    `/zones/${row.zone_id}/email/sending/subdomains/${row.sending_tag}/dns`,
  ).catch(() => []);
  return records
    .filter((r) => r.type === 'TXT' || r.type === 'MX' || r.type === 'CNAME')
    .map((r) => {
      const name = r.name ?? '';
      const content = r.content ?? '';
      // TXT content may come wrapped in quotes.
      const text = content.replace(/^"/, '');
      const label =
        r.type === 'MX'
          ? 'Return path MX'
          : name.includes('_domainkey')
            ? 'DKIM'
            : name.startsWith('_dmarc') || text.startsWith('v=DMARC1')
              ? 'DMARC'
              : text.startsWith('v=spf1')
                ? 'SPF'
                : (r.type ?? '');
      return {
        label,
        type: r.type as DnsRecord['type'],
        name,
        content: r.type === 'MX' && r.priority != null ? `${r.priority} ${content}` : content,
        // Cloudflare writes and locks these in the zone itself.
        status: 'verified' as const,
      };
    });
}

async function domainDetail(env: Env, row: DomainRow): Promise<DomainDetail> {
  const [records, addresses, webhook, daily] = await Promise.all([
    sendingRecords(env, row),
    inboundAddresses(env.DB, row.name),
    receivingWebhook(env.DB, row.name),
    dailyStats(env.DB, row.name),
  ]);
  return {
    ...toDomain(row),
    zone: row.zone_name ?? zoneOf(row.name),
    writtenBy: row.sending_tag ? 'Cloudflare Email Service' : 'sendmcp',
    spamRate: null,
    records,
    events: [{ type: 'added', label: 'Domain added', at: row.created_at }],
    inboundEnabled: row.inbound !== null,
    inboundAddresses: addresses,
    webhook,
    openTracking: row.open_tracking === 1,
    clickTracking: row.click_tracking === 1,
    daily,
    tls: 'opportunistic',
    projectPaused: row.paused === 1,
  };
}

const DAYS = 30;

/** Emails per day over the last 30 days that reached each delivery stage, oldest day first. */
async function dailyStats(db: D1Database, domain: string): Promise<DailyStat[]> {
  const since = daysAgo(DAYS - 1).slice(0, 10);
  // note: scans the domain's events in SQL; an index on emails (domain) joins if domains grow large.
  const { results } = await db
    .prepare(
      `SELECT substr(ev.at, 1, 10) AS date, ev.type, COUNT(DISTINCT ev.email_id) AS n
         FROM email_events ev JOIN emails e ON e.id = ev.email_id
         WHERE e.domain = ? AND e.test = 0 AND ev.at >= ?
           AND ev.type IN ('sent', 'delivered', 'bounced', 'complained')
         GROUP BY date, ev.type`,
    )
    .bind(domain, since)
    .all<{ date: string; type: keyof Omit<DailyStat, 'date'>; n: number }>();
  const days = Array.from(
    { length: DAYS },
    (_, i): DailyStat => ({
      date: daysAgo(DAYS - 1 - i).slice(0, 10),
      sent: 0,
      delivered: 0,
      bounced: 0,
      complained: 0,
    }),
  );
  for (const r of results) {
    const day = days.find((d) => d.date === r.date);
    if (day) day[r.type] = r.n;
  }
  return days;
}

const getDomainRow = (db: D1Database, name: string) =>
  db.prepare(`${DOMAIN_SELECT} WHERE d.name = ?`).bind(name).first<DomainRow>();

/** The queue this Worker consumes (wrangler.jsonc); delivery events for each domain go there too. */
const EVENTS_QUEUE = 'sendmcp-events';
const SENDING_EVENTS = [
  'message.delivered',
  'message.deferred',
  'message.bounced',
  'message.failed',
  'message.rejected',
  'message.complained',
];

interface EventSubscription {
  name: string;
  source: { type: string; domain?: string };
}

const PAGE = 100;

/** Domains with a zone whose events do not reach this Worker's queue yet, and what adding one needs. */
async function eventSubscriptions(env: Env) {
  const account = await accountId(env);
  const path = `/accounts/${account}/event_subscriptions/subscriptions`;
  const [queues, { results }] = await Promise.all([
    cf<{ queue_id: string; queue_name: string }[]>(env, `/accounts/${account}/queues`),
    env.DB.prepare('SELECT name, zone_id FROM domains WHERE zone_id IS NOT NULL').all<{
      name: string;
      zone_id: string;
    }>(),
  ]);
  const queue = queues.find((q) => q.queue_name === EVENTS_QUEUE);
  const existing: EventSubscription[] = [];
  for (let page = 1; queue; page++) {
    const batch = await cf<EventSubscription[]>(
      env,
      `${path}?queue_id=${queue.queue_id}&per_page=${PAGE}&page=${page}`,
    );
    existing.push(...batch);
    if (batch.length < PAGE) break;
  }
  const subscribed = (domain: string) =>
    existing.some(
      (s) =>
        s.source.type === 'email.sending' &&
        (s.source.domain === domain || s.name === `sendmcp ${domain}`),
    );
  return { path, queue, missing: results.filter((d) => !subscribed(d.name)) };
}

/** Names of the domains whose delivery events do not reach sendmcp. */
export const unsubscribedDomains = async (env: Env) =>
  (await eventSubscriptions(env)).missing.map((d) => d.name);

/**
 * Subscribes the Worker's queue to delivery events, which move emails past `sent`, for `only` or
 * every domain that has none yet. Safe to repeat. Needs Queues Edit; without it emails stay at
 * `sent` and the setup checks ask the owner to sign in again.
 */
export async function subscribeDeliveryEvents(env: Env, only?: string) {
  const { path, queue, missing } = await eventSubscriptions(env);
  if (!queue) return;
  for (const d of missing)
    if (!only || d.name === only)
      await cf(env, path, 'POST', {
        name: `sendmcp ${d.name}`,
        enabled: true,
        source: { type: 'email.sending', zone_id: d.zone_id, domain: d.name },
        destination: { type: 'queues.queue', queue_id: queue.queue_id },
        events: SENDING_EVENTS,
      });
}

const warnUnsubscribed = (e: unknown) =>
  console.warn('delivery events not subscribed', e instanceof Error ? e.message : e);

/** Mounted at /api, behind the owner check. */
export const dashboardDomains = new Hono<AppEnv>()
  .get('/zones', async (c) => c.json(await listZones(c.env)))
  .get('/domains', async (c) => {
    const { results } = await c.env.DB.prepare(`${DOMAIN_SELECT} ORDER BY d.name`).all<DomainRow>();
    return c.json(results.map(toDomain));
  })
  .get('/domains/:name', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    return c.json(await domainDetail(c.env, row));
  })
  .post('/domains', async (c) => {
    const raw = (await body<{ name: string }>(c)).name;
    const name = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/\.$/, '') : '';
    if (!HOSTNAME.test(name))
      fail(422, 'validation_error', `${name || 'name'} is not a domain name`);
    if (await getDomainRow(c.env.DB, name)) fail(409, 'domain_exists', `${name} is already added`);

    const zone = await findZone(c.env, name);
    if (!zone)
      fail(
        422,
        'zone_not_found',
        `${name} is not on Cloudflare DNS in this account. Email Service sends only from domains whose zone is on Cloudflare: add the zone first.`,
      );
    const path = `/zones/${zone.id}/email/sending/subdomains`;
    // Re-adding a domain whose sending subdomain survived a removal or a reset adopts it.
    const sub = await cf<SendingSubdomain>(c.env, path, 'POST', { name }).catch(async (e) => {
      if (!(e instanceof CfError && /already exists/i.test(e.message))) throw e;
      const found = (await cf<SendingSubdomain[]>(c.env, path)).find((s) => s.name === name);
      if (!found) throw e;
      return found;
    });

    // Every domain belongs to a project; a manual add gets a project named after the domain.
    const existing = await c.env.DB.prepare('SELECT id FROM projects WHERE name = ?')
      .bind(name)
      .first<{ id: string }>();
    const projectId = existing?.id ?? newId();
    const createdAt = now();
    await c.env.DB.batch([
      ...(existing
        ? []
        : [
            c.env.DB.prepare(
              'INSERT INTO projects (id, name, paused, daily_limit, created_at) VALUES (?, ?, 0, NULL, ?)',
            ).bind(projectId, name, createdAt),
          ]),
      c.env.DB.prepare(
        `INSERT INTO domains (name, project_id, status, created_at, zone_id, zone_name, sending_tag)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        name,
        projectId,
        sub.enabled ? 'verified' : 'pending',
        createdAt,
        zone.id,
        zone.name,
        sub.tag,
      ),
    ]);
    await subscribeDeliveryEvents(c.env, name).catch(warnUnsubscribed);
    const row = (await getDomainRow(c.env.DB, name)) ?? notFound('Domain');
    await emitDomain(c.env, 'domain.created', row);
    return c.json(await domainDetail(c.env, row), 201);
  })
  .patch('/domains/:name', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    const b = await body<{
      projectId: string;
      inbound: boolean;
      openTracking: boolean;
      clickTracking: boolean;
    }>(c);
    const flags = ['inbound', 'openTracking', 'clickTracking'] as const;
    if (b.projectId === undefined && flags.every((f) => b[f] === undefined))
      fail(422, 'validation_error', 'Send projectId, inbound, openTracking or clickTracking');
    for (const f of flags)
      if (b[f] !== undefined && typeof b[f] !== 'boolean')
        fail(422, 'validation_error', `${f} must be true or false`);
    if (b.projectId !== undefined) {
      if (typeof b.projectId !== 'string') fail(422, 'validation_error', 'projectId is a string');
      const project = await c.env.DB.prepare('SELECT id FROM projects WHERE id = ?')
        .bind(b.projectId)
        .first();
      if (!project) notFound('Project');
      await c.env.DB.prepare('UPDATE domains SET project_id = ? WHERE name = ?')
        .bind(b.projectId, row.name)
        .run();
    }
    if (b.openTracking !== undefined || b.clickTracking !== undefined) {
      const open = b.openTracking ?? row.open_tracking === 1;
      const click = b.clickTracking ?? row.click_tracking === 1;
      await c.env.DB.prepare(
        'UPDATE domains SET open_tracking = ?, click_tracking = ? WHERE name = ?',
      )
        .bind(open ? 1 : 0, click ? 1 : 0, row.name)
        .run();
      // Queued sends have no request to read the host from, so tracked links use the saved one.
      if (open || click) await setConfig(c.env.DB, { tracking_origin: new URL(c.req.url).origin });
    }
    if (b.inbound === true && !row.inbound) await enableInbound(c.env, row, scriptName(c.req.url));
    if (b.inbound === false && row.inbound) await disableInbound(c.env, row);
    const moved = (await getDomainRow(c.env.DB, row.name)) ?? notFound('Domain');
    await emitDomain(c.env, 'domain.updated', moved);
    return c.json(await domainDetail(c.env, moved));
  })
  .post('/domains/:name/verify', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    // Cloudflare's only state flag is `enabled`; domains added before M2 have no subdomain to read.
    if (row.zone_id && row.sending_tag) {
      const sub = await cf<SendingSubdomain>(
        c.env,
        `/zones/${row.zone_id}/email/sending/subdomains/${row.sending_tag}`,
      );
      const status: Domain['status'] = sub.enabled ? 'verified' : 'pending';
      if (status !== row.status) {
        await c.env.DB.prepare('UPDATE domains SET status = ? WHERE name = ?')
          .bind(status, row.name)
          .run();
        row.status = status;
        await emitDomain(c.env, 'domain.updated', row);
      }
      // Re-check also repairs a subscription the first add could not make.
      await subscribeDeliveryEvents(c.env, row.name).catch(warnUnsubscribed);
    }
    return c.json(await domainDetail(c.env, row));
  })
  .post('/domains/:name/inbound/addresses', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    const address = inboundAddress(row, (await body<{ address: string }>(c)).address);
    await addAddress(c.env, row, address, scriptName(c.req.url));
    return c.json(await domainDetail(c.env, row), 201);
  })
  // E09-04: the domain mails its own receiving address, so the owner sees the round trip in Inbound.
  .post('/domains/:name/inbound/test', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    if (!row.inbound) fail(409, 'inbound_off', `Turn on inbound for ${row.name} first.`);
    const addresses = await inboundAddresses(c.env.DB, row.name);
    const to = addresses.find((a) => a.startsWith('test@')) ?? addresses[0];
    if (!to) fail(409, 'inbound_off', `${row.inbound} has no receiving address. Add one first.`);
    const sentAt = now();
    const id = await sendEmail(
      c.env,
      { keyId: null, keyName: 'Dashboard', test: false, domain: null, projects: null },
      {
        from: `sendmcp <test@${row.name}>`,
        to,
        subject: `sendmcp inbound test ${sentAt.slice(0, 19).replace('T', ' ')}`,
        text: `Sent by sendmcp from ${row.name} to ${to} at ${sentAt}. It shows in Inbound within a minute.`,
      },
    );
    return c.json({ id, to }, 201);
  })
  .delete('/domains/:name/inbound/addresses/:address', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    await removeAddress(c.env, row, c.req.param('address').toLowerCase());
    return c.json(await domainDetail(c.env, row));
  })
  .delete('/domains/:name', async (c) => {
    const row = (await getDomainRow(c.env.DB, c.req.param('name'))) ?? notFound('Domain');
    // Routing rules point at this Worker; leaving them would bounce mail with no owner.
    if (row.inbound) await disableInbound(c.env, row);
    if (row.zone_id && row.sending_tag) {
      // Disables sending and removes the DNS records Cloudflare wrote. Already gone is fine.
      await cf(
        c.env,
        `/zones/${row.zone_id}/email/sending/subdomains/${row.sending_tag}`,
        'DELETE',
      ).catch((e) => {
        if (!(e instanceof CfError && e.status === 404)) throw e;
      });
    }
    // Before the row goes: webhooks limited to this domain go with it.
    await emitDomain(c.env, 'domain.deleted', row);
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM api_keys WHERE domain = ?').bind(row.name),
      c.env.DB.prepare('DELETE FROM domains WHERE name = ?').bind(row.name),
    ]);
    return c.body(null, 204);
  });
