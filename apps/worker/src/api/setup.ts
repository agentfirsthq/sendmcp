// Setup checks (E02-05), settings (E10-05) and the update check (E01-03).
// A token cannot list its own permissions without API Tokens Read, so every check is a probe:
// call the endpoint sendmcp needs and report what failed.
import { Hono } from 'hono';
import type { Alerts, Settings, SetupCheck } from '../../../web/src/lib/types';
import { teamDomain } from '../auth/access';
import { type AppEnv, body, type Ctx, fail } from '../lib/app';
import { accountId, cf } from '../lib/cf';
import { getConfig, setConfig } from '../lib/config';
import { unsubscribedDomains } from './domains';

const TOKENS_URL = 'https://dash.cloudflare.com/profile/api-tokens';
const PLANS_URL = 'https://dash.cloudflare.com/?to=/:account/workers/plans';

type Probe<T> = { ok: true; value: T } | { ok: false; error: string };

const probe = <T>(run: () => Promise<T>): Promise<Probe<T>> =>
  run().then(
    (value) => ({ ok: true as const, value }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );

interface SendingLimits {
  quota: { unit: 'day' | 'hour'; value: number } | null;
}
interface Subscription {
  state: string;
  rate_plan?: { id?: string; public_name?: string };
}

/** One round of probes, shared by /setup and /settings. */
async function probeAccount(env: Env) {
  const acct = await probe(() => accountId(env));
  const id = acct.ok ? acct.value : '';
  const oauth = !env.CLOUDFLARE_API_TOKEN;
  const [token, zones, sending, subs, access, events, cfg] = await Promise.all([
    // tokens/verify only knows API tokens. An OAuth grant is live when /user answers.
    // Account-owned API tokens (cfat_) verify on the account endpoint, user tokens on /user.
    probe(() =>
      oauth
        ? cf(env, '/user').then(() => ({ status: 'active' }))
        : cf<{ status: string }>(env, '/user/tokens/verify').catch(() =>
            cf<{ status: string }>(env, `/accounts/${id}/tokens/verify`),
          ),
    ),
    probe(() => cf<{ name: string }[]>(env, '/zones?per_page=50')),
    probe(() => cf<SendingLimits>(env, `/accounts/${id}/email/sending/limits`)),
    probe(() => cf<Subscription[]>(env, `/accounts/${id}/subscriptions`)),
    probe(() => teamDomain(env)),
    probe(() => unsubscribedDomains(env)),
    getConfig(env.DB),
  ]);
  // Write scopes cannot be probed without writing; a sign-in stores what Cloudflare granted.
  const scope = oauth ? cfg.cf_token_scope?.split(' ') : undefined;
  const permissions = [
    zones.ok && 'Zone Read',
    sending.ok && 'Email Sending',
    access.ok && 'Access',
    events.ok && !events.value.length && 'Queues Edit',
  ].filter((p): p is string => Boolean(p));
  return { oauth, acct, token, zones, sending, subs, access, events, permissions, scope };
}

type Probes = Awaited<ReturnType<typeof probeAccount>>;

/**
 * Workers Paid: billing says so when the token has Billing Read. Otherwise Email Sending answering
 * is the proof, since the Free plan has no Email Sending. Neither → not confirmed.
 */
function planCheck(p: Probes): SetupCheck {
  const base = { id: 'plan', label: 'Workers Paid', fixUrl: PLANS_URL } as const;
  if (p.subs.ok) {
    const paid = p.subs.value.some(
      (s) => /workers/i.test(s.rate_plan?.id ?? '') && /paid|provisioned/i.test(s.state),
    );
    return paid
      ? {
          id: 'plan',
          label: base.label,
          ok: true,
          detail: 'Needed for Queues and the Email Sending binding',
        }
      : {
          ...base,
          ok: false,
          detail:
            'This account is on the Workers Free plan. Queues and Email Sending need Workers Paid.',
        };
  }
  if (p.sending.ok)
    return {
      id: 'plan',
      label: base.label,
      ok: true,
      detail: 'Email Sending answers, so the account is on Workers Paid',
    };
  return {
    ...base,
    ok: false,
    detail:
      'Could not confirm the plan: the token has no Billing Read and Email Sending did not answer.',
  };
}

/** Delivery events (delivered, bounced) reach sendmcp through one Queue subscription per domain. */
function eventsCheck(p: Probes, fixUrl: string): SetupCheck {
  const base = { id: 'events', label: 'Delivery events' } as const;
  if (!p.events.ok)
    return {
      ...base,
      ok: false,
      detail: `Could not read event subscriptions: ${p.events.error}`,
      fixUrl,
    };
  if (p.events.value.length)
    return {
      ...base,
      ok: false,
      detail: `${p.events.value.join(', ')} stay at Sent: no delivery events. ${p.oauth ? 'Sign in with Cloudflare again' : 'Add Queues Edit to the token, then re-check the domain'} so sendmcp can subscribe.`,
      fixUrl,
    };
  return { ...base, ok: true, detail: 'Delivered, bounced and complaint events reach sendmcp' };
}

function checks(p: Probes): SetupCheck[] {
  const quota = p.sending.ok ? p.sending.value.quota : null;
  const missing = [
    !p.zones.ok && 'Zone Read',
    !p.sending.ok && 'Email Sending Edit',
    !p.access.ok && 'Access: Organizations Read',
    p.scope && !p.scope.includes('zone-settings.write') && 'Zone Settings Edit (for inbound)',
  ].filter(Boolean);
  // With "Sign in with Cloudflare" the fix for a missing grant is signing in again.
  const label = p.oauth ? 'Cloudflare sign-in' : 'API token';
  const fixUrl = p.oauth ? '/oauth/cloudflare/start' : TOKENS_URL;
  const tokenOk = p.token.ok && p.token.value.status === 'active';
  const zoneNames = p.zones.ok ? p.zones.value.map((z) => z.name) : [];
  return [
    planCheck(p),
    p.sending.ok
      ? {
          id: 'sending',
          label: 'Email Sending',
          ok: true,
          detail: `Turned on for this account${quota ? ` · ${quota.unit === 'day' ? 'daily' : 'hourly'} quota ${quota.value.toLocaleString('en-US')}` : ''}`,
        }
      : {
          id: 'sending',
          label: 'Email Sending',
          ok: false,
          detail: `Email Sending did not answer: ${p.sending.error}`,
          fixUrl: 'https://dash.cloudflare.com/?to=/:account/email-service',
        },
    !p.acct.ok
      ? { id: 'token', label, ok: false, detail: p.acct.error, fixUrl }
      : !tokenOk
        ? {
            id: 'token',
            label,
            ok: false,
            detail: p.token.ok
              ? `The token is ${p.token.value.status}.`
              : `The token is invalid: ${p.token.error}`,
            fixUrl,
          }
        : missing.length
          ? {
              id: 'token',
              label,
              ok: false,
              detail: `Missing ${missing.join(', ')}.`,
              fixUrl,
            }
          : {
              id: 'token',
              label,
              ok: true,
              detail: 'Active, with the permissions sendmcp needs',
            },
    eventsCheck(p, fixUrl),
    zoneNames.length
      ? {
          id: 'zones',
          label: 'Zones',
          ok: true,
          detail: `${zoneNames.length} visible: ${zoneNames.slice(0, 5).join(', ')}${zoneNames.length > 5 ? ', …' : ''}`,
        }
      : {
          id: 'zones',
          label: 'Zones',
          ok: false,
          detail: p.zones.ok
            ? 'The token sees no zones. Add the domains you send from to its zone resources.'
            : `Could not list zones: ${p.zones.error}`,
          fixUrl,
        },
  ];
}

const DAY = 24 * 60 * 60 * 1000;

/** Latest GitHub release of REPO, cached in config for a day. Failures keep the old value. */
async function latestRelease(env: Env): Promise<Settings['latest']> {
  const cfg = await getConfig(env.DB);
  const cached = cfg.latest_release ? (JSON.parse(cfg.latest_release) as Settings['latest']) : null;
  if (cfg.latest_checked_at && Date.now() - Date.parse(cfg.latest_checked_at) < DAY) return cached;
  try {
    const res = await fetch(`https://api.github.com/repos/${env.REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'sendmcp' },
    });
    if (!res.ok && res.status !== 404) throw new Error(`GitHub ${res.status}`);
    const rel = res.ok
      ? ((await res.json()) as { tag_name: string; name?: string; body?: string })
      : null;
    const latest = rel
      ? {
          version: rel.tag_name.replace(/^v/, ''),
          note: (rel.name || rel.body?.split('\n')[0] || '').trim(),
        }
      : null;
    await setConfig(env.DB, {
      latest_release: JSON.stringify(latest),
      latest_checked_at: new Date().toISOString(),
    });
    return latest;
  } catch (e) {
    console.error('version: update check', e);
    return cached;
  }
}

/** D1 reports its file size on every statement; R2 has no size API, so sum one listing. */
async function storage(env: Env): Promise<Settings['storage']> {
  const { meta } = await env.DB.prepare('SELECT 1').run();
  // note: counts the first 1000 objects only; switch to the GraphQL analytics API once R2 holds more.
  const list = await env.BLOBS.list({ limit: 1000 });
  return { d1Bytes: meta.size_after, r2Bytes: list.objects.reduce((n, o) => n + o.size, 0) };
}

const RETENTION = [7, 30, 90] as const;

/** Cloudflare's targets warn, Gmail's sender limit pauses. */
export const DEFAULT_ALERTS: Alerts = {
  bounceWarn: 2,
  bouncePause: 5,
  complaintWarn: 0.1,
  complaintPause: 0.3,
};

function alertThresholds(cfg: { alert_thresholds?: string | undefined }): Alerts {
  try {
    return { ...DEFAULT_ALERTS, ...JSON.parse(cfg.alert_thresholds ?? '{}') };
  } catch {
    return DEFAULT_ALERTS;
  }
}

const pct = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 100;

function checkAlerts(current: Alerts, a: Partial<Alerts>): Alerts {
  const next = { ...current, ...a };
  for (const k of Object.keys(DEFAULT_ALERTS) as (keyof Alerts)[])
    if (!pct(next[k]))
      fail(422, 'validation_error', `alerts.${k} must be a percent above 0 and up to 100`);
  if (next.bounceWarn >= next.bouncePause || next.complaintWarn >= next.complaintPause)
    fail(422, 'validation_error', 'The warning level must be below the pause level');
  return next;
}

async function settings(c: Ctx): Promise<Settings> {
  const [cfg, p, latest, store] = await Promise.all([
    getConfig(c.env.DB),
    probeAccount(c.env),
    latestRelease(c.env),
    storage(c.env),
  ]);
  const retention = Number(cfg.log_retention_days ?? 30);
  return {
    workerUrl: new URL(c.req.url).origin,
    ownerEmail: cfg.owner_email ?? '',
    teamDomain: cfg.access_team ?? '',
    token: {
      valid: p.token.ok && p.token.value.status === 'active',
      permissions: p.permissions,
      zones: p.zones.ok ? p.zones.value.length : 0,
    },
    storage: store,
    logRetentionDays: RETENTION.find((d) => d === retention) ?? 30,
    deployPing: cfg.deploy_ping !== '0',
    alerts: alertThresholds(cfg),
    version: c.env.VERSION,
    latest,
  };
}

/** Dashboard routes, mounted under /api behind the owner check. */
export const setupRoutes = new Hono<AppEnv>()
  .get('/setup', async (c) => c.json(checks(await probeAccount(c.env))))
  .get('/settings', async (c) => c.json(await settings(c)))
  .patch('/settings', async (c) => {
    const b = await body<{
      logRetentionDays: number;
      deployPing: boolean;
      alerts: Partial<Alerts>;
    }>(c);
    const alerts =
      b.alerts === undefined || b.alerts === null
        ? undefined
        : typeof b.alerts === 'object'
          ? checkAlerts(alertThresholds(await getConfig(c.env.DB)), b.alerts)
          : fail(422, 'validation_error', 'alerts must be an object');
    if (b.logRetentionDays !== undefined && !RETENTION.some((d) => d === b.logRetentionDays))
      fail(422, 'validation_error', 'logRetentionDays must be 7, 30 or 90');
    if (b.deployPing !== undefined && typeof b.deployPing !== 'boolean')
      fail(422, 'validation_error', 'deployPing must be a boolean');
    await setConfig(c.env.DB, {
      ...(b.logRetentionDays !== undefined && { log_retention_days: String(b.logRetentionDays) }),
      ...(b.deployPing !== undefined && { deploy_ping: b.deployPing ? '1' : '0' }),
      ...(alerts && { alert_thresholds: JSON.stringify(alerts) }),
    });
    return c.json(await settings(c));
  });

/** Public: `GET /version`, no auth, so an agent can tell whether an update is out. */
export const versionRoute = new Hono<AppEnv>().get('/version', async (c) =>
  c.json({ version: c.env.VERSION, latest: await latestRelease(c.env) }),
);
