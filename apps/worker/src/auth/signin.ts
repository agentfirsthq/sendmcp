// "Sign in with Cloudflare" (OAuth 2.0 code flow with PKCE). It replaces both deploy secrets:
// the granted token is what sendmcp calls the Cloudflare API with, and the profile email becomes the
// owner that the Access policy lets in. Nothing is asked at deploy time.
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { subscribeDeliveryEvents } from '../api/domains';
import { type AppEnv, type Ctx, HttpError } from '../lib/app';
import { CfError, cf, saveTokens, tokenRequest } from '../lib/cf';
import { getConfig, setConfig } from '../lib/config';
import { ensureAccessApp } from './access';

const AUTHORIZE_URL = 'https://dash.cloudflare.com/oauth2/auth';
const CALLBACK = '/oauth/cloudflare/callback';
const COOKIE = 'cf_signin';

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
/** PKCE S256: base64url(SHA-256(verifier)). */
export const s256 = async (s: string) =>
  b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));

/** The redirect registered on the OAuth client: this Worker's own callback unless CF_OAUTH_REDIRECT says otherwise. */
const redirectUri = (c: Ctx) => c.env.CF_OAUTH_REDIRECT || new URL(CALLBACK, c.req.url).href;

/** `state` carries this Worker's origin (for a redirect page elsewhere) and a nonce that ties it to this browser. */
export const encodeState = (origin: string, nonce: string) =>
  b64url(new TextEncoder().encode(JSON.stringify({ o: origin, n: nonce })));

function decodeState(state: string): { o?: string; n?: string } {
  try {
    return JSON.parse(atob(state.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return {};
  }
}

/** Back to the sign-in page with a reason it can show. */
const back = (c: Ctx, error: string) =>
  c.redirect(`/app/access?error=${encodeURIComponent(error)}`);

interface Account {
  id: string;
}

/**
 * Anyone can open a fresh deploy, so the sign-in must prove the person owns this Worker: one of the
 * accounts they granted has to own the workers.dev subdomain the request came in on. Subdomains are
 * unique, so this cannot match another account.
 * note: the first sign-in must use the workers.dev URL; a custom domain alone cannot be proven here.
 */
async function ownerAccount(c: Ctx, token: string): Promise<string> {
  const { hostname } = new URL(c.req.url);
  const accounts = await cf<Account[]>(c.env, '/accounts', 'GET', undefined, token);
  if (['localhost', '127.0.0.1'].includes(hostname) && c.env.LOCAL_DEV === '1') {
    const only = accounts[0];
    if (accounts.length === 1 && only) return only.id;
  }
  for (const a of accounts) {
    const sub = await cf<{ subdomain: string }>(
      c.env,
      `/accounts/${a.id}/workers/subdomain`,
      'GET',
      undefined,
      token,
    ).catch(() => null);
    if (sub && hostname.endsWith(`.${sub.subdomain}.workers.dev`)) return a.id;
  }
  throw new HttpError(
    403,
    'not_owner',
    'None of the Cloudflare accounts you granted runs this Worker. Sign in with the account it is deployed in, from its workers.dev URL.',
  );
}

export const signinRoutes = new Hono<AppEnv>()
  .get('/start', async (c) => {
    if (!c.env.CF_OAUTH_CLIENT_ID)
      return back(
        c,
        'Cloudflare sign-in is off: create an OAuth client in your Cloudflare account and set CF_OAUTH_CLIENT_ID.',
      );
    const verifier = random();
    const nonce = random();
    setCookie(c, COOKIE, `${nonce}.${verifier}`, {
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/oauth/cloudflare',
      maxAge: 600,
    });
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: c.env.CF_OAUTH_CLIENT_ID,
      redirect_uri: redirectUri(c),
      scope: c.env.CF_OAUTH_SCOPES,
      state: encodeState(new URL(c.req.url).origin, nonce),
      code_challenge: await s256(verifier),
      code_challenge_method: 'S256',
    }).toString();
    return c.redirect(url.href);
  })
  .get('/callback', async (c) => {
    const q = c.req.query();
    if (q.error) return back(c, q.error_description || q.error);
    const [nonce, verifier] = (getCookie(c, COOKIE) ?? '').split('.');
    deleteCookie(c, COOKIE, { path: '/oauth/cloudflare', secure: true });
    if (!q.code || !nonce || !verifier || decodeState(q.state ?? '').n !== nonce)
      return back(c, 'The sign-in expired or was started in another browser. Try again.');

    try {
      const tokens = await tokenRequest(c.env, {
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: redirectUri(c),
        code_verifier: verifier,
      });
      const account = await ownerAccount(c, tokens.access_token);
      const user = await cf<{ email: string }>(
        c.env,
        '/user',
        'GET',
        undefined,
        tokens.access_token,
      );
      const email = user.email.trim().toLowerCase();
      const cfg = await getConfig(c.env.DB);
      // Once claimed, only the same person can sign in again (a lost or revoked grant).
      if (cfg.owner_email && cfg.owner_email !== email)
        throw new HttpError(403, 'not_owner', `This sendmcp belongs to another Cloudflare user.`);
      await setConfig(c.env.DB, { owner_email: email, cf_account: account });
      await saveTokens(c.env, tokens);
      await ensureAccessApp(c.env, new URL(c.req.url).host);
      // A new sign-in may grant Queues Edit that earlier domain adds lacked.
      await subscribeDeliveryEvents(c.env).catch((e) =>
        console.warn('delivery events not subscribed', e instanceof Error ? e.message : e),
      );
    } catch (e) {
      if (e instanceof HttpError || e instanceof CfError) return back(c, e.message);
      throw e;
    }
    // A full page load, so Cloudflare Access signs the owner in before the dashboard opens.
    return c.redirect('/app/setup');
  });
