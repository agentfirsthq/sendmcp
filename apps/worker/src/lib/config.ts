// Installation state in the D1 `config` table: the Cloudflare sign-in, Access ids and settings.
export interface Config {
  /** the owner, from their Cloudflare profile at the first sign-in */
  owner_email?: string;
  /** the account proven to own this Worker at sign-in */
  cf_account?: string;
  cf_access_token?: string;
  cf_refresh_token?: string;
  /** ms since epoch */
  cf_token_expires?: string;
  /** scopes of the current grant, as the token endpoint returned them */
  cf_token_scope?: string;
  access_app_id?: string;
  access_policy_id?: string;
  /** JWT audience tag of the Access application; its presence means the dashboard is protected */
  access_aud?: string;
  /** e.g. team.cloudflareaccess.com */
  access_team?: string;
  /** the email the Access policy currently allows */
  access_email?: string;
  log_retention_days?: string;
  /** JSON of Alerts (web types); missing means DEFAULT_ALERTS */
  alert_thresholds?: string;
  /** '0' turns the anonymous install ping off */
  deploy_ping?: string;
  /** JSON of the latest GitHub release, `{ version, note }` or null, refreshed daily */
  latest_release?: string;
  latest_checked_at?: string;
  /** this Worker's origin, saved when tracking is turned on; tracked links and the pixel point here */
  tracking_origin?: string;
}

export async function getConfig(db: D1Database): Promise<Config> {
  const { results } = await db
    .prepare('SELECT key, value FROM config')
    .all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export async function setConfig(
  db: D1Database,
  patch: { [K in keyof Config]?: Config[K] | undefined },
): Promise<void> {
  const stmt = db.prepare(
    'INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
  const rows = Object.entries(patch).filter((e): e is [string, string] => e[1] !== undefined);
  if (rows.length) await db.batch(rows.map(([k, v]) => stmt.bind(k, v)));
}
