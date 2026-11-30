// Cloudflare Access is the only way into the dashboard. sendmcp keeps no passwords or
// sessions: Access signs the owner in and the Worker checks the JWT it forwards on every request.
// The owner is whoever proved, with "Sign in with Cloudflare", that they run this Worker (signin.ts).
import { Hono } from 'hono';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AccessStatus } from '../../../web/src/lib/types';
import { type AppEnv, type Ctx, fail } from '../lib/app';
import { accountId, CfError, cf } from '../lib/cf';
import { type Config, getConfig, setConfig } from '../lib/config';

/** Paths the Access application covers. The public API and /mcp stay outside: keys and OAuth guard them. */
const DASHBOARD_PATHS = ['/app', '/api/*', '/oauth/authorize'];

const host = (c: Ctx) => new URL(c.req.url).host;

/** `wrangler dev` has no Access in front of it; LOCAL_DEV=1 in .dev.vars opens localhost only. */
const isLocalDev = (c: Ctx) =>
  c.env.LOCAL_DEV === '1' && ['localhost', '127.0.0.1'].includes(new URL(c.req.url).hostname);

/** The Zero Trust team domain (team.cloudflareaccess.com), or null before Zero Trust onboarding. */
export async function teamDomain(env: Env): Promise<string | null> {
  const acct = await accountId(env);
  try {
    const org = await cf<{ auth_domain?: string } | null>(
      env,
      `/accounts/${acct}/access/organizations`,
    );
    return org?.auth_domain || null;
  } catch (e) {
    if (e instanceof CfError && e.status === 404) return null;
    throw e;
  }
}

interface AccessApp {
  id: string;
  aud: string;
  domain: string;
  policies?: { id: string; precedence?: number }[];
}

const ownerPolicy = (email: string) => ({
  name: 'sendmcp owner',
  decision: 'allow',
  include: [{ email: { email } }],
});

/** Creates or updates the owner policy; returns its id. A policy deleted in Zero Trust is recreated. */
async function upsertPolicy(env: Env, acct: string, cfg: Config, email: string): Promise<string> {
  if (cfg.access_policy_id) {
    try {
      await cf(
        env,
        `/accounts/${acct}/access/policies/${cfg.access_policy_id}`,
        'PUT',
        ownerPolicy(email),
      );
      return cfg.access_policy_id;
    } catch (e) {
      if (!(e instanceof CfError && e.status === 404)) throw e;
    }
  }
  const created = await cf<{ id: string }>(
    env,
    `/accounts/${acct}/access/policies`,
    'POST',
    ownerPolicy(email),
  );
  return created.id;
}

/**
 * Idempotent: finds the application for this host or creates it, attaches the owner policy and
 * stores the audience tag. Policies the owner added in Zero Trust are kept.
 */
export async function ensureAccessApp(env: Env, workerHost: string): Promise<void> {
  const cfg = await getConfig(env.DB);
  const email = cfg.owner_email;
  if (!email) fail(409, 'not_signed_in', 'Sign in with Cloudflare first.');
  const team = await teamDomain(env);
  if (!team)
    fail(
      409,
      'zero_trust_missing',
      'Create a Zero Trust organization first at https://one.dash.cloudflare.com/',
    );
  const acct = await accountId(env);
  const policyId = await upsertPolicy(env, acct, cfg, email);

  const domain = `${workerHost}${DASHBOARD_PATHS[0]}`;
  const apps = await cf<AccessApp[]>(
    env,
    `/accounts/${acct}/access/apps?domain=${encodeURIComponent(domain)}&exact=true`,
  );
  const existing = apps.find((a) => a.domain === domain);
  const others = (existing?.policies ?? []).filter((p) => p.id !== policyId);
  const appBody = {
    name: `sendmcp (${workerHost})`,
    type: 'self_hosted',
    domain,
    destinations: DASHBOARD_PATHS.map((p) => ({ type: 'public', uri: `${workerHost}${p}` })),
    session_duration: '24h',
    app_launcher_visible: false,
    policies: [policyId, ...others.map((p) => p.id)].map((id, i) => ({ id, precedence: i + 1 })),
  };
  const app = existing
    ? await cf<AccessApp>(env, `/accounts/${acct}/access/apps/${existing.id}`, 'PUT', appBody)
    : await cf<AccessApp>(env, `/accounts/${acct}/access/apps`, 'POST', appBody);

  await setConfig(env.DB, {
    access_app_id: app.id,
    access_policy_id: policyId,
    access_aud: app.aud,
    access_team: team,
    access_email: email,
  });
}

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Verifies an Access JWT (signature, issuer, audience, expiry) and returns its email claim. */
async function verifyAccessJwt(token: string, team: string, aud: string): Promise<string | null> {
  let keys = jwks.get(team);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`));
    jwks.set(team, keys);
  }
  const { payload } = await jwtVerify(token, keys, { issuer: `https://${team}`, audience: aud });
  return typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
}

/**
 * Who may see the dashboard. 'unprotected' = no Access application yet, so only the
 * "Protect your dashboard" page works. Once one exists this fails closed: a missing or
 * invalid JWT (application deleted or misconfigured later) is a 403, never an open dashboard.
 */
async function gate(c: Ctx): Promise<'unprotected' | 'owner'> {
  if (isLocalDev(c)) return 'owner';
  const cfg = await getConfig(c.env.DB);
  if (!cfg.access_aud || !cfg.access_team) return 'unprotected';
  const token = c.req.header('cf-access-jwt-assertion');
  const who = token
    ? await verifyAccessJwt(token, cfg.access_team, cfg.access_aud).catch(() => null)
    : null;
  if (!cfg.access_email || who !== cfg.access_email)
    fail(403, 'access_denied', 'Cloudflare Access did not sign this request in as the owner.');
  return 'owner';
}

/** Shows enough of the owner email to recognise it, for visitors before the dashboard is protected. */
const mask = (email: string) => email.replace(/^(.).*?(@.*)$/, '$1***$2');

async function status(c: Ctx, state: 'unprotected' | 'owner'): Promise<AccessStatus> {
  const cfg = await getConfig(c.env.DB);
  const email = cfg.owner_email ?? null;
  return {
    signInReady: Boolean(c.env.CF_OAUTH_CLIENT_ID),
    signedIn: Boolean(email),
    teamDomain: cfg.access_team ?? null,
    appCreated: Boolean(cfg.access_aud),
    ownerEmail: email && (state === 'owner' ? email : mask(email)),
    workerHost: host(c),
  };
}

// Mounted under /api before the owner middleware: these two work before Access exists.
// Retrying the application (say, after creating the Zero Trust team) is safe for anyone to trigger:
// it only ever allows the owner who signed in with Cloudflare.
export const accessRoutes = new Hono<AppEnv>()
  .get('/access', async (c) => c.json(await status(c, await gate(c))))
  .post('/access', async (c) => {
    const state = await gate(c);
    await ensureAccessApp(c.env, host(c));
    return c.json(await status(c, state));
  });

/** Dashboard API middleware: everything except /api/access needs the owner. */
export async function requireOwner(c: Ctx, next: () => Promise<void>) {
  if ((await gate(c)) === 'unprotected')
    fail(
      403,
      'access_required',
      'Protect the dashboard with Cloudflare Access first: open /app/access.',
    );
  await next();
}

/** Serves the SPA under /app. Before Access exists only the "Protect your dashboard" page opens. */
export async function serveApp(c: Ctx) {
  const url = new URL(c.req.url);
  const isFile = /\/[^/]+\.[a-z0-9]+$/i.test(url.pathname);
  // A page URL can end in a domain name (/app/domains/shipfast.app), so a "file" that is
  // missing falls through to the SPA when the browser is asking for a page.
  const asset = isFile ? await c.env.ASSETS.fetch(c.req.raw) : null;
  if (asset && (asset.status !== 404 || !c.req.header('accept')?.includes('text/html')))
    return asset;
  const state = await gate(c);
  if (state === 'unprotected' && url.pathname !== '/app/access') return c.redirect('/app/access');
  const page = await c.env.ASSETS.fetch(new Request(new URL('/app/', url), c.req.raw));
  // Link previews need absolute image URLs, and the host is only known per deploy.
  return new HTMLRewriter()
    .on('meta[property="og:image"], meta[name="twitter:image"]', {
      element(el) {
        el.setAttribute('content', new URL(el.getAttribute('content') ?? '', url.origin).href);
      },
    })
    .transform(page);
}
