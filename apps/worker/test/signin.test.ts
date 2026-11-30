import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeState } from '../src/auth/signin';
import { getConfig, setConfig } from '../src/lib/config';

const HOST = 'https://sendmcp.acme.workers.dev';
const ok = (result: unknown) => Response.json({ success: true, errors: [], result });

const get = (path: string, cookie?: string) =>
  exports.default.fetch(`${HOST}${path}`, {
    redirect: 'manual',
    headers: cookie ? { cookie } : {},
  });

/** Starts a sign-in and returns the cookie and state it set, as the browser would carry them. */
async function start() {
  const res = await get('/oauth/cloudflare/start');
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const url = new URL(res.headers.get('location') ?? '');
  return { res, cookie, url, state: url.searchParams.get('state') ?? '' };
}

/** Cloudflare as seen by the sign-in: token endpoint, profile, accounts and their subdomains. */
function mockCloudflare(user = 'Owner@Example.com', subdomain = 'acme') {
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname === '/oauth2/token')
      return Response.json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 });
    if (url.pathname.endsWith('/user')) return ok({ email: user });
    if (url.pathname.endsWith('/accounts')) return ok([{ id: 'other' }, { id: 'acc1' }]);
    if (url.pathname.endsWith('/other/workers/subdomain')) return ok({ subdomain: 'elsewhere' });
    if (url.pathname.endsWith('/acc1/workers/subdomain')) return ok({ subdomain });
    if (url.pathname.endsWith('/access/organizations'))
      return ok({ auth_domain: 'team.cloudflareaccess.com' });
    if (url.pathname.endsWith('/access/policies')) return ok({ id: 'pol1' });
    if (url.pathname.endsWith('/access/apps') && method === 'GET') return ok([]);
    if (url.pathname.endsWith('/access/apps')) return ok({ id: 'app1', aud: 'aud1' });
    return Response.json({ success: false, errors: [{ message: 'unmocked' }] }, { status: 404 });
  });
  return calls;
}

beforeEach(() => env.DB.exec('DELETE FROM config'));
afterEach(() => vi.restoreAllMocks());

describe('sign in with Cloudflare', () => {
  it('sends the browser to Cloudflare with a PKCE challenge', async () => {
    const { url, cookie, state } = await start();
    expect(url.origin + url.pathname).toBe('https://dash.cloudflare.com/oauth2/auth');
    expect(url.searchParams.get('client_id')).toBe('client1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(`${HOST}/oauth/cloudflare/callback`);
    expect(cookie).toMatch(/^cf_signin=/);
    expect(state).not.toBe('');
  });

  it('makes the person who runs this Worker the owner and protects the dashboard', async () => {
    const calls = mockCloudflare();
    const { cookie, state } = await start();
    const res = await get(`/oauth/cloudflare/callback?code=c1&state=${state}`, cookie);
    expect(res.headers.get('location')).toBe('/app/setup');
    const cfg = await getConfig(env.DB);
    expect(cfg).toMatchObject({
      owner_email: 'owner@example.com',
      cf_account: 'acc1',
      cf_refresh_token: 'rt1',
      access_email: 'owner@example.com',
      access_aud: 'aud1',
    });
    expect(calls).toContain('POST /oauth2/token');
  });

  it('refuses an account that does not run this Worker', async () => {
    mockCloudflare('eve@example.com', 'eve');
    const { cookie, state } = await start();
    const res = await get(`/oauth/cloudflare/callback?code=c1&state=${state}`, cookie);
    expect(res.headers.get('location')).toMatch(/^\/app\/access\?error=None%20of/);
    expect((await getConfig(env.DB)).owner_email).toBeUndefined();
  });

  it('refuses another user once the Worker has an owner', async () => {
    await setConfig(env.DB, { owner_email: 'owner@example.com' });
    mockCloudflare('eve@example.com');
    const { cookie, state } = await start();
    const res = await get(`/oauth/cloudflare/callback?code=c1&state=${state}`, cookie);
    expect(res.headers.get('location')).toMatch(/another%20Cloudflare%20user/);
  });

  it('rejects a callback that this browser did not start', async () => {
    const calls = mockCloudflare();
    const { cookie } = await start();
    const forged = encodeState(HOST, 'someone-else');
    const res = await get(`/oauth/cloudflare/callback?code=c1&state=${forged}`, cookie);
    expect(res.headers.get('location')).toMatch(/expired/);
    expect(calls).not.toContain('POST /oauth2/token');
  });

  it('shows the reason when the owner declines on Cloudflare', async () => {
    const res = await get('/oauth/cloudflare/callback?error=access_denied');
    expect(res.headers.get('location')).toBe('/app/access?error=access_denied');
  });
});
