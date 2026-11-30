import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** A request authenticated with an API key (public API). */
export interface KeyAuth {
  id: string;
  name: string;
  permission: 'full' | 'sending' | 'test';
  domain: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { key: KeyAuth } };
export type Ctx = Context<AppEnv>;

/** Thrown anywhere in a handler; rendered as a Resend-shaped error body by `app.onError`. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    override readonly name: string,
    message: string,
  ) {
    super(message);
  }
}

export function fail(status: ContentfulStatusCode, name: string, message: string): never {
  throw new HttpError(status, name, message);
}

export function notFound(what: string): never {
  throw new HttpError(404, 'not_found', `${what} not found`);
}

/** Resend's error body: `{ statusCode, name, message }`. */
export const errorBody = (status: number, name: string, message: string) => ({
  statusCode: status,
  name,
  message,
});

/** Parses a JSON body; a malformed body is a 422 like Resend's validation errors. */
export async function body<T = Record<string, unknown>>(c: Ctx): Promise<Partial<T>> {
  const data: unknown = await c.req.json().catch(() => undefined);
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    fail(422, 'validation_error', 'Body must be a JSON object');
  return data as Partial<T>;
}

/** Resend's `limit` query parameter: 20 by default, 1 to 100. */
export const limitOf = (raw: string | undefined) => {
  if (raw === undefined) return 20;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100)
    fail(422, 'validation_error', 'limit must be a whole number from 1 to 100');
  return n;
};

export const newId = () => crypto.randomUUID();

export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
export const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const now = () => new Date().toISOString();

export const startOfDay = () => `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;

/** ISO time `days` ago; created_at is stored as an ISO string, so plain comparison sorts right. */
export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
