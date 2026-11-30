// Hand-written URL search validators. Unknown or malformed values are dropped, never thrown.
// Keys are `T | undefined` so screens can clear a filter with `{ ...s, key: undefined }`.

type Raw = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

const oneOf =
  <T extends string>(...values: T[]) =>
  (v: unknown): T | undefined =>
    values.includes(v as T) ? (v as T) : undefined;

/** Makes every key optional so links can pass only the params they set, e.g. `search={{ open: id }}`. */
const optional =
  <T extends object>(fn: (s: Raw) => T) =>
  (s: Raw): { [K in keyof T]?: T[K] } =>
    fn(s);

/** `?add` / `?add=1` / `?add=true` → true */
const flag = (v: unknown) =>
  v === true || v === '' || v === 1 || v === '1' || v === 'true' ? true : undefined;

export const emailsSearch = optional((s) => ({
  status: oneOf('delivered', 'bounced', 'delayed', 'scheduled')(s.status),
  domain: str(s.domain),
  key: str(s.key),
  q: str(s.q),
  open: str(s.open),
}));
export const inboundSearch = optional((s) => ({ address: str(s.address), open: str(s.open) }));
export const domainsSearch = optional((s) => ({ add: flag(s.add) }));
export const suppressionsSearch = optional((s) => ({
  origin: oneOf('bounce', 'complaint', 'manual')(s.origin),
  domain: str(s.domain),
  open: str(s.open),
  add: flag(s.add),
}));
export const logsSearch = optional((s) => ({
  status: oneOf('errors', '2xx')(s.status),
  source: oneOf('mcp', 'sdk')(s.source),
  key: str(s.key),
  q: str(s.q),
  open: str(s.open),
}));
export const templatesSearch = optional((s) => ({ create: flag(s.create), open: str(s.open) }));
export const webhooksSearch = optional((s) => ({ create: flag(s.create), open: str(s.open) }));
export const keysSearch = optional((s) => ({ create: flag(s.create) }));
