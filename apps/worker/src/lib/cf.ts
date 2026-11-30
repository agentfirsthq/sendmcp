// Thin client for the Cloudflare REST API. The token is the one the owner granted with
// "Sign in with Cloudflare" (OAuth, kept in D1 and refreshed here). CLOUDFLARE_API_TOKEN, when set,
// wins: local development and tests use it, and so can an owner who prefers a hand-made token.
import { getConfig, setConfig } from './config';

const API = 'https://api.cloudflare.com/client/v4';
const OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';

export class CfError extends Error {
  constructor(
    /** HTTP status from Cloudflare; 0 when the call never left the Worker */
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
}

export interface OAuthTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  /** space-separated scopes Cloudflare granted */
  scope?: string;
}

/** Calls the OAuth token endpoint (code exchange or refresh). PKCE public client: no secret. */
export async function tokenRequest(env: Env, params: Record<string, string>): Promise<OAuthTokens> {
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.CF_OAUTH_CLIENT_ID, ...params }),
  });
  const data = (await res.json().catch(() => null)) as
    | (OAuthTokens & { error?: string; error_description?: string })
    | null;
  if (!res.ok || !data?.access_token)
    throw new CfError(
      res.status,
      data?.error_description || data?.error || `token endpoint ${res.status}`,
    );
  return data;
}

/** Stores a granted token set; `expires_in` becomes an absolute time. */
export async function saveTokens(env: Env, t: OAuthTokens): Promise<void> {
  const expires = Date.now() + (t.expires_in ?? 3600) * 1000;
  await setConfig(env.DB, {
    cf_access_token: t.access_token,
    cf_refresh_token: t.refresh_token,
    cf_token_expires: String(expires),
    ...(t.scope && { cf_token_scope: t.scope }),
  });
  cached = { token: t.access_token, expires };
}

let cached: { token: string; expires: number } | undefined;
let refreshing: Promise<string> | undefined;

// note: dedupes refreshes within one isolate only; two isolates refreshing in the same second
// can trip refresh-token reuse detection. If that shows up, move the refresh into a Durable Object.
async function oauthToken(env: Env): Promise<string> {
  if (cached && cached.expires - Date.now() > 60_000) return cached.token;
  const cfg = await getConfig(env.DB);
  const expires = Number(cfg.cf_token_expires ?? 0);
  if (cfg.cf_access_token && expires - Date.now() > 60_000) {
    cached = { token: cfg.cf_access_token, expires };
    return cached.token;
  }
  const refresh = cfg.cf_refresh_token;
  if (!refresh)
    throw new CfError(0, 'Not signed in with Cloudflare. Open /app/access and sign in.');
  refreshing ??= tokenRequest(env, { grant_type: 'refresh_token', refresh_token: refresh })
    .then(async (t) => {
      await saveTokens(env, { refresh_token: refresh, ...t });
      return t.access_token;
    })
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

export async function cf<T>(
  env: Env,
  path: string,
  method = 'GET',
  payload?: unknown,
  token?: string,
): Promise<T> {
  const bearer = token ?? env.CLOUDFLARE_API_TOKEN ?? (await oauthToken(env));
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${bearer}`,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const data = (await res.json().catch(() => null)) as CfEnvelope<T> | null;
  if (!res.ok || !data?.success)
    throw new CfError(
      res.status,
      `${method} ${path.split('?')[0]}: ${data?.errors?.map((e) => e.message).join('; ') || res.statusText}`,
    );
  return data.result;
}

let cachedAccount: string | undefined;

/**
 * The account the Worker runs in: CLOUDFLARE_ACCOUNT_ID, else the one proven at sign-in,
 * else the only account the token sees.
 */
export async function accountId(env: Env): Promise<string> {
  if (env.CLOUDFLARE_ACCOUNT_ID) return env.CLOUDFLARE_ACCOUNT_ID;
  if (cachedAccount) return cachedAccount;
  const stored = (await getConfig(env.DB)).cf_account;
  if (stored) {
    cachedAccount = stored;
    return stored;
  }
  const accounts = await cf<{ id: string }[]>(env, '/accounts');
  const only = accounts.length === 1 ? accounts[0] : undefined;
  if (!only)
    throw new CfError(
      0,
      accounts.length
        ? 'The token sees several accounts. Set CLOUDFLARE_ACCOUNT_ID.'
        : 'The token sees no account.',
    );
  cachedAccount = only.id;
  return only.id;
}
