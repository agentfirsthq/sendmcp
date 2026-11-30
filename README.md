<p align="center">
  <a href="https://sendmcp.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/wordmark-dark.svg">
      <img src=".github/wordmark-light.svg" alt="sendmcp" height="64">
    </picture>
  </a>
</p>

<h3 align="center">Free email for all your projects. Open source, on your own Cloudflare.</h3>

<p align="center">
  A self-hosted Resend alternative: an email API and MCP server for unlimited domains,<br>
  running as one Cloudflare Worker that your agent can set up and operate.
</p>

<p align="center">
  <a href="https://github.com/agentfirsthq/sendmcp/actions/workflows/ci.yml"><img src="https://github.com/agentfirsthq/sendmcp/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/agentfirsthq/sendmcp/releases"><img src="https://img.shields.io/github/v/release/agentfirsthq/sendmcp?color=ff5a4e" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/agentfirsthq/sendmcp?color=111111" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/API-Resend--compatible-111111" alt="Resend-compatible API">
  <img src="https://img.shields.io/badge/MCP-31%20tools-111111" alt="MCP server with 31 tools">
</p>

<p align="center">
  <a href="https://sendmcp.dev"><b>Website</b></a> ·
  <a href="#deploy"><b>Deploy</b></a> ·
  <a href="#use-the-api"><b>API</b></a> ·
  <a href="#use-it-from-your-agent"><b>MCP</b></a> ·
  <a href="https://sendmcp.dev/blog/"><b>Guides</b></a> ·
  <a href="https://github.com/agentfirsthq/sendmcp/releases"><b>Releases</b></a>
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/agentfirsthq/sendmcp"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

<p align="center">
  <img src=".github/demo.gif" alt="sendmcp dashboard: sent emails, a domain with its DNS and inbound setup, connected agents, API keys" width="900">
</p>

## Why sendmcp

Resend's free plan stops at 3 domains, and the fourth project costs $20 a month even if it sends ten
emails. sendmcp runs in your Cloudflare account instead, so every side project gets email from its own
domain, and an app that already uses the Resend SDK only needs a new base URL.

- **Unlimited domains and projects** from one deploy.
- **Resend-compatible API**: same paths, error names and `re_` keys. Keep your code.
- **Your agent runs it**: Claude Code, Cursor or Codex sends and reads email, creates keys, webhooks and
  templates and checks delivery over MCP.
- **Your data stays in your account**: D1 for metadata, R2 for bodies, Cloudflare Access for the
  dashboard. No passwords, no third-party service.

## Features

| Feature             | What you get                                                                            |
| ------------------- | --------------------------------------------------------------------------------------- |
| **Sending**         | single and batch sends (up to 100), scheduled sends, cancel, idempotency keys, test keys |
| **Domains**         | add in the dashboard or with `POST /domains`; Cloudflare writes DKIM, SPF and DMARC      |
| **Inbound mail**    | receiving addresses per domain, delivered to your webhooks as `email.received`          |
| **Webhooks**        | Resend's event names, Svix-style signatures, replay                                      |
| **Templates**       | drafts, publish, `{{{VARIABLES}}}`                                                       |
| **Deliverability**  | bounce and complaint suppressions, delivery events, a daily limit per project           |
| **Observability**   | request logs, email history, setup checks with a link to fix each problem               |
| **Dashboard**       | every setting has a page, behind Cloudflare Access                                      |
| **MCP server**      | 31 tools over OAuth, each running the same route as the dashboard                       |

Transactional email only (sign-up, magic links, receipts, alerts). No marketing or bulk mail: Cloudflare
Email Sending does not allow it.

## How it works

```mermaid
flowchart LR
  app["Your app<br>(Resend SDK)"] -->|REST API| worker
  agent["Your agent<br>(Claude Code, Cursor, Codex)"] -->|MCP over OAuth| worker
  you["You"] -->|Dashboard behind Access| worker
  subgraph cf["Your Cloudflare account"]
    worker["sendmcp Worker"]
    worker --> d1[("D1<br>metadata")]
    worker --> r2[("R2<br>bodies")]
    worker --> send["Email Sending"]
    routing["Email Routing"] -->|inbound| worker
    send -->|delivery events| queue["Queues"] --> worker
  end
```

## Before you deploy

1. **Workers Paid plan** on the Cloudflare account. Queues and Email Sending need it.
2. **Zero Trust organization.** Open [Zero Trust](https://one.dash.cloudflare.com/) once and pick a
   team name. The free plan is enough; Cloudflare asks for payment details even on Free.
3. **Email Sending turned on** for the account (Email Service in the dashboard).

No secrets and no API token: the one value you paste is the ID of an OAuth client you create yourself.

## Deploy

1. Click **Deploy to Cloudflare** above. Cloudflare copies the repo into your GitHub account and
   creates the D1 database, R2 bucket and queue. It asks for nothing else.
2. Create an OAuth client in your Cloudflare account: **Manage Account → OAuth clients → Create**
   ([docs](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)).
   - Type: public client, Authorization Code with PKCE (no secret).
   - Redirect URI: `https://sendmcp.<your-subdomain>.workers.dev/oauth/cloudflare/callback`.
   - Scopes: the ones in `CF_OAUTH_SCOPES` in [`wrangler.jsonc`](wrangler.jsonc), listed below.
3. In the repo copy from step 1, put the client ID in `CF_OAUTH_CLIENT_ID` in `wrangler.jsonc` and
   commit. Workers Builds redeploys the Worker.
4. Open the Worker URL (`https://sendmcp.<your-subdomain>.workers.dev`) and click **Sign in with
   Cloudflare**. Pick the account the Worker runs in and approve what sendmcp asks for. sendmcp checks
   that this account runs the Worker, makes you the owner and creates a Cloudflare Access application
   that lets in your Cloudflare email only.
5. Sign in to Access with the one-time code it emails you. The **Get started** page runs the setup
   checks and tells you what is missing, with a link to fix each one.

The first sign-in has to use the workers.dev URL: that is how sendmcp proves the account owns it.
Revoke sendmcp any time in your Cloudflare profile under OAuth authorizations, then sign in again.

<details>
<summary><b>What the sign-in grants, and why</b></summary>

| Permission                       | Used for                              |
| -------------------------------- | ------------------------------------- |
| User details · Read              | your email, the dashboard owner       |
| Account · Read, Workers · Read   | proving the account runs this Worker  |
| Email Sending · Edit             | sending and quota checks              |
| Access: Apps and Policies · Edit | protecting the dashboard              |
| Access: Organizations · Read     | finding your Zero Trust team domain   |
| Zone · Read                      | listing the domains you can send from |
| DNS · Edit                       | writing DKIM, SPF and DMARC records   |
| Email Routing · Edit             | receiving mail                        |
| Zone Settings · Edit             | turning on the receiving subdomain    |
| Queues · Edit                    | delivery events (delivered, bounced)  |
| Offline access                   | refreshing the sign-in token          |

Prefer a hand-made API token? Set it with `wrangler secret put CLOUDFLARE_API_TOKEN` (same
permissions, plus `CLOUDFLARE_ACCOUNT_ID` if it sees several accounts). It overrides the sign-in token.

</details>

<details>
<summary><b>Deploy from a clone</b></summary>

Set `CF_OAUTH_CLIENT_ID` in `wrangler.jsonc` first (step 2 above).

```bash
pnpm install
```

```bash
pnpm build && pnpm run deploy
```

`pnpm run deploy` applies the D1 migrations, then runs `wrangler deploy`. Use `pnpm run deploy`, not
`pnpm deploy`, which is a different pnpm command.

</details>

## Use the API

Point the Resend SDK at your Worker and use a key from the dashboard (**API keys**):

```bash
RESEND_BASE_URL=https://sendmcp.<your-subdomain>.workers.dev
RESEND_API_KEY=re_...
```

```ts
import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);

await resend.emails.send({
  from: 'hello@yourdomain.com',
  to: 'you@example.com',
  subject: 'It works',
  html: '<p>Sent through sendmcp.</p>',
});
```

The Python SDK reads `RESEND_API_URL` instead. A `test` key (`re_test_...`) accepts sends and never
delivers them.

| Area | Same as Resend | Different or missing |
| --- | --- | --- |
| Emails | send, batch of up to 100, retrieve, list, update, cancel, `scheduled_at` | attachments are base64 `content` only, no share link |
| Requests | bodies, error shape, cursor pagination, `Idempotency-Key` | no rate-limit headers; a daily limit per project plus Cloudflare's account quota |
| Domains, API keys | same endpoints; a domain's id is its name | full access keys only; Cloudflare writes the DNS records into your zone |
| Templates | drafts, publish, `{{{VARIABLES}}}` | none |
| Webhooks | Resend's event names, Svix-style signature headers | no `contact.*` events |
| Suppressions, logs | | dashboard and MCP only |
| Marketing | | `/broadcasts`, `/audiences`, `/contacts` return 501 |

Errors use Resend's shape: `{ "statusCode": 403, "name": "invalid_api_key", "message": "..." }`.

## Use it from your agent

Add `https://sendmcp.<your-subdomain>.workers.dev/mcp` to Claude, Cursor, ChatGPT or Codex as a remote MCP
server and approve access once in the browser (OAuth). In Claude Code:

```bash
claude mcp add --transport http sendmcp https://sendmcp.<your-subdomain>.workers.dev/mcp
```

The server has 31 tools: projects, domains and tracking, API keys, sending and reading emails, inbound
mail, webhooks with replay, templates, suppressions, request logs, the daily quota and the setup checks.
Each tool runs the same route as the dashboard.

## Update

The setup page and `GET /version` say when a new release is out. The Deploy button created your own copy
of the repo, so pull the new release into it (or merge the upstream tag) and Workers Builds redeploys.
Migrations run as part of the deploy.

## Develop

Requires Node 24+ and pnpm.

```bash
pnpm install
```

```bash
cp .dev.vars.example .dev.vars
```

`LOCAL_DEV=1` in `.dev.vars` lets `wrangler dev` on localhost skip Cloudflare Access. It has no effect on
any other host. Put an API token in `CLOUDFLARE_API_TOKEN` there, since OAuth sign-in only
returns to workers.dev URLs.

```bash
pnpm -C apps/worker db:migrate && pnpm -C apps/worker dev
```

```bash
VITE_DATA=live pnpm dev
```

Without `VITE_DATA=live` the dev server runs on mock data; production builds always use the Worker API.
If the Worker is not on port 8787, set `WORKER_URL=http://localhost:<port>`.

```bash
pnpm check
```

`pnpm check` runs Biome, the TypeScript checks and the Worker tests.

| Path             | What                                                                        |
| ---------------- | --------------------------------------------------------------------------- |
| `apps/worker`    | the Worker: Hono, D1 migrations, Access, public API, MCP server             |
| `apps/web`       | the dashboard SPA (React, Vite), served by the Worker at `/app`             |
| `wrangler.jsonc` | Worker config, at the root so the Deploy button builds the whole workspace |

## Contributing

Bug reports and pull requests are welcome. Open an [issue](https://github.com/agentfirsthq/sendmcp/issues)
first for anything larger than a fix, and run `pnpm check` before you push.

## Security

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/agentfirsthq/sendmcp/security/advisories/new), not in a
public issue.

## License

[MIT](LICENSE). Built by [agentfirsthq](https://agentfirsthq.com): tools that your agent can set up and
run.
