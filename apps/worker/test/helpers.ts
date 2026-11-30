import { env, exports } from 'cloudflare:workers';
import type { KeyPermission } from '../../web/src/lib/types';
import { createKey } from '../src/api/keys';

/** A JSON request body for `fetch`. */
export const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(data),
});

/** Dashboard request as the owner: LOCAL_DEV=1 on localhost skips Cloudflare Access. */
export const asOwner = (path: string, init?: RequestInit) =>
  exports.default.fetch(`http://localhost${path}`, init);

/** Public API request with `Authorization: Bearer <token>`. */
export const withKey = (token: string, path: string, init: RequestInit = {}) =>
  exports.default.fetch(`https://sendmcp.example.com${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` },
  });

/** Creates a key straight in D1 and returns its token. Sending keys need an existing domain. */
export async function newKey(permission: KeyPermission = 'full', domain: string | null = null) {
  return (await createKey(env.DB, { name: `test ${permission}`, permission, domain })).token;
}
