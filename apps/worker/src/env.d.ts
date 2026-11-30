/** Secrets live in `.dev.vars` locally and `wrangler secret put` in production, so `wrangler types` cannot see them. */
interface Env {
  /** Optional. Overrides the OAuth token from "Sign in with Cloudflare"; local dev and tests use it. */
  CLOUDFLARE_API_TOKEN?: string;
  /** Needed only when CLOUDFLARE_API_TOKEN can see more than one account. */
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** `1` in .dev.vars lets `wrangler dev` on localhost skip Cloudflare Access. */
  LOCAL_DEV?: string;
}
