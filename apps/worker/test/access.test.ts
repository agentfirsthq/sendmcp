import { env, exports } from 'cloudflare:workers';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setConfig } from '../src/lib/config';

const HOST = 'https://sendmcp.example.com';
const TEAM = 'team.cloudflareaccess.com';
const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(`${HOST}${path}`, { headers, redirect: 'manual' });

const ok = (result: unknown) => Response.json({ success: true, errors: [], result });

/** Answers the Cloudflare API calls the Access setup makes, and records them. */
function mockCloudflare(jwks?: object) {
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname === '/cdn-cgi/access/certs') return Response.json(jwks);
    if (url.pathname.endsWith('/access/organizations')) return ok({ auth_domain: TEAM });
    if (url.pathname.endsWith('/access/policies')) return ok({ id: 'pol1' });
    if (url.pathname.endsWith('/access/apps') && method === 'GET') return ok([]);
    if (url.pathname.endsWith('/access/apps')) return ok({ id: 'app1', aud: 'aud1' });
    return Response.json(
      { success: false, errors: [{ code: 1, message: 'unmocked' }] },
      { status: 404 },
    );
  });
  return calls;
}

beforeEach(() => env.DB.exec('DELETE FROM config'));
afterEach(() => vi.restoreAllMocks());

describe('before an Access application exists', () => {
  it('opens only the Protect your dashboard page', async () => {
    const res = await get('/app/emails');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app/access');
  });

  it('closes the rest of the dashboard API', async () => {
    const res = await get('/api/keys');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ name: 'access_required' });
  });

  it('shows visitors a masked owner email', async () => {
    await setConfig(env.DB, { owner_email: 'owner@example.com' });
    const res = await get('/api/access');
    expect(await res.json()).toEqual({
      signInReady: true,
      signedIn: true,
      teamDomain: null,
      appCreated: false,
      ownerEmail: 'o***@example.com',
      workerHost: 'sendmcp.example.com',
    });
  });

  it('will not create the application before anyone signed in', async () => {
    mockCloudflare();
    const res = await exports.default.fetch(`${HOST}/api/access`, { method: 'POST' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ name: 'not_signed_in' });
  });

  it('creates the application for this host with the owner policy', async () => {
    await setConfig(env.DB, { owner_email: 'owner@example.com' });
    const calls = mockCloudflare();
    const res = await exports.default.fetch(`${HOST}/api/access`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(calls).toContain('POST /client/v4/accounts/acc1/access/policies');
    expect(calls).toContain('POST /client/v4/accounts/acc1/access/apps');
    const row = await env.DB.prepare("SELECT value FROM config WHERE key = 'access_aud'").first();
    expect(row).toEqual({ value: 'aud1' });
  });
});

describe('once the dashboard is protected', () => {
  let key: CryptoKey;
  let jwks: object;
  const jwt = (claims: { email: string; aud?: string }) =>
    new SignJWT({ email: claims.email })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(`https://${TEAM}`)
      .setAudience(claims.aud ?? 'aud1')
      .setExpirationTime('5m')
      .sign(key);

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    key = pair.privateKey;
    jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }] };
  });
  beforeEach(async () => {
    mockCloudflare(jwks);
    await setConfig(env.DB, {
      access_aud: 'aud1',
      access_team: TEAM,
      access_email: 'owner@example.com',
      owner_email: 'owner@example.com',
      access_policy_id: 'pol1',
    });
  });

  it('lets the owner in', async () => {
    const res = await get('/api/keys', {
      'cf-access-jwt-assertion': await jwt({ email: 'Owner@Example.com' }),
    });
    expect(res.status).toBe(200);
  });

  it.each([
    ['no JWT', {}],
    ['garbage', { 'cf-access-jwt-assertion': 'not.a.jwt' }],
  ])('fails closed with %s', async (_, headers) => {
    const res = await get('/api/keys', headers);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ name: 'access_denied' });
  });

  it('rejects another signed-in user', async () => {
    const res = await get('/api/keys', {
      'cf-access-jwt-assertion': await jwt({ email: 'eve@example.com' }),
    });
    expect(res.status).toBe(403);
  });

  it('rejects a token for another Access application', async () => {
    const token = await jwt({ email: 'owner@example.com', aud: 'other' });
    expect((await get('/api/keys', { 'cf-access-jwt-assertion': token })).status).toBe(403);
  });

  it('serves the dashboard for a page URL ending in a domain name', async () => {
    const res = await get('/app/domains/mail.shipfast.app', {
      'cf-access-jwt-assertion': await jwt({ email: 'owner@example.com' }),
      accept: 'text/html',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<div id="root">');
  });

  it('no longer redirects the dashboard to the Access page', async () => {
    const res = await get('/app/emails', {
      'cf-access-jwt-assertion': await jwt({ email: 'owner@example.com' }),
    });
    expect(res.headers.get('location')).toBeNull();
  });
});
