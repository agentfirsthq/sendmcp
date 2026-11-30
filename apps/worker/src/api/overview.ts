// Dashboard overview: sidebar counts, today's quota and warnings.
import { Hono } from 'hono';
import type { Counts, Quota } from '../../../web/src/lib/types';
import { countSent } from '../emails/store';
import { countUnread } from '../inbound/routes';
import { type AppEnv, daysAgo, startOfDay } from '../lib/app';
import { accountId, cf } from '../lib/cf';
import { listSuppressions } from './suppressions';

const count = async (db: D1Database, table: 'domains' | 'api_keys' | 'webhooks' | 'templates') => {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
};

/** Mounted at /api, behind the owner check. */
export const dashboardOverview = new Hono<AppEnv>()
  .get('/counts', async (c) => {
    const [emails30d, domains, keys, agents, suppressions, inboundUnread, webhooks, templates] =
      await Promise.all([
        countSent(c.env.DB, daysAgo(30)),
        count(c.env.DB, 'domains'),
        count(c.env.DB, 'api_keys'),
        c.env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_grants WHERE refresh_hash IS NOT NULL')
          .first<{ n: number }>()
          .then((r) => r?.n ?? 0),
        listSuppressions(c.env)
          .then((s) => s.length)
          .catch(() => 0),
        countUnread(c.env.DB),
        count(c.env.DB, 'webhooks'),
        count(c.env.DB, 'templates'),
      ]);
    const body: Counts = {
      emails30d,
      inboundUnread,
      domains,
      suppressions,
      keys,
      agents,
      webhooks,
      templates,
    };
    return c.json(body);
  })
  .get('/quota', async (c) => {
    const [limits, sentToday] = await Promise.all([
      accountId(c.env)
        .then((id) =>
          cf<{ quota: { unit: 'day' | 'hour'; value: number } | null }>(
            c.env,
            `/accounts/${id}/email/sending/limits`,
          ),
        )
        .catch(() => null),
      countSent(c.env.DB, startOfDay()),
    ]);
    const quota = limits?.quota;
    const body: Quota = {
      sentToday,
      dailyLimit: quota?.unit === 'day' ? quota.value : null,
    };
    return c.json(body);
  })
  .get('/warnings', (c) => c.json([]));
