-- Installation settings and Access state, one row per key.
CREATE TABLE config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  -- null = no project limit, only the Cloudflare account quota applies
  daily_limit INTEGER CHECK (daily_limit > 0),
  created_at TEXT NOT NULL
);

CREATE TABLE domains (
  name TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('verified', 'pending', 'failed')),
  created_at TEXT NOT NULL,
  -- where Cloudflare Email Service tracks the domain: its zone and the sending subdomain tag
  zone_id TEXT,
  zone_name TEXT,
  sending_tag TEXT,
  -- the receiving subdomain (in.<name>) while inbound is on, else null
  inbound TEXT,
  -- opt-in open and click tracking, applied when an email is handed to Cloudflare
  open_tracking INTEGER NOT NULL DEFAULT 0,
  click_tracking INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX domains_project ON domains (project_id);

-- Only the SHA-256 of a token is stored; the token itself is returned once, by create.
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (permission IN ('full', 'sending', 'test')),
  -- a sending key limited to one domain; deleting the domain deletes the key
  domain TEXT REFERENCES domains (name) ON DELETE CASCADE,
  uses INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  created_at TEXT NOT NULL
);

-- M1 sending. Bodies and attachments live in R2 under emails/<id>.json;
-- D1 keeps what lists, filters and quotas read.
CREATE TABLE emails (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  key_id TEXT,
  key_name TEXT NOT NULL,
  from_addr TEXT NOT NULL,
  -- JSON arrays of addresses
  to_addrs TEXT NOT NULL,
  cc_addrs TEXT NOT NULL DEFAULT '[]',
  bcc_addrs TEXT NOT NULL DEFAULT '[]',
  reply_to TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL,
  -- JSON array of { name, value }
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (
    status IN ('scheduled', 'canceled', 'queued', 'sent', 'delivered', 'bounced', 'complained', 'failed')
  ),
  -- when a scheduled email is due; the cron trigger queues it then
  scheduled_at TEXT,
  -- Cloudflare's message id once the binding accepted the message
  message_id TEXT,
  -- 1 for test keys: recorded, never handed to Cloudflare
  test INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX emails_created ON emails (created_at DESC, id DESC);
CREATE INDEX emails_project_created ON emails (project_id, created_at);
CREATE INDEX emails_due ON emails (scheduled_at) WHERE status = 'scheduled';
-- Delivery events from Cloudflare name the email by its message id.
CREATE INDEX emails_message ON emails (message_id);

CREATE TABLE email_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_id TEXT NOT NULL REFERENCES emails (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX email_events_email ON email_events (email_id, id);

-- Idempotency-Key (E04-02): the first response for 24 hours, per API key.
CREATE TABLE idempotency (
  key_id TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  body_hash TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (key_id, idem_key)
);

-- MCP over OAuth 2.1 (E08). Clients register themselves (RFC 7591); a grant is one approval by the
-- owner and is what the Agents page lists and revokes. Codes and tokens are stored as SHA-256.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- JSON array
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('full', 'read')),
  -- JSON array of project ids the agent may touch; null means every project
  projects TEXT,
  redirect_uri TEXT NOT NULL,
  code_hash TEXT UNIQUE,
  code_challenge TEXT,
  code_expires_at TEXT,
  refresh_hash TEXT UNIQUE,
  calls INTEGER NOT NULL DEFAULT 0,
  last_call_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX oauth_tokens_grant ON oauth_tokens (grant_id);

CREATE TABLE tool_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grant_id TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  result TEXT NOT NULL,
  ok INTEGER NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX tool_calls_at ON tool_calls (at DESC);

-- Request log (E05-02): public API calls and the routes MCP tools run. Kept for the retention
-- setting; secrets are redacted and bodies clipped before they are stored.
CREATE TABLE request_logs (
  id TEXT PRIMARY KEY,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  -- SDK and version from the User-Agent, or the MCP client's name
  source TEXT NOT NULL,
  via_mcp INTEGER NOT NULL CHECK (via_mcp IN (0, 1)),
  key_name TEXT,
  request_body TEXT NOT NULL,
  response_body TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX request_logs_created ON request_logs (created_at DESC);

-- Inbound. Email Routing on a subdomain takes literal rules only, so each address
-- that reaches this Worker has its own rule. Parsed fields live here; the raw .eml in R2 under
-- inbound/<id>.eml.
CREATE TABLE inbound_addresses (
  address TEXT PRIMARY KEY,
  domain TEXT NOT NULL REFERENCES domains (name) ON DELETE CASCADE,
  rule_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX inbound_addresses_domain ON inbound_addresses (domain);

CREATE TABLE inbound (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL REFERENCES domains (name) ON DELETE CASCADE,
  from_addr TEXT NOT NULL,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  message_id TEXT,
  -- JSON [{ name, value }]
  headers TEXT NOT NULL,
  text TEXT,
  html TEXT,
  size INTEGER NOT NULL,
  unread INTEGER NOT NULL DEFAULT 1 CHECK (unread IN (0, 1)),
  received_at TEXT NOT NULL
);
CREATE INDEX inbound_received ON inbound (received_at DESC, id DESC);
CREATE INDEX inbound_to ON inbound (to_addr);

-- Webhooks (E13): Resend's event names and payloads, signed like Svix.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  -- JSON array of event names, e.g. ["email.delivered", "email.received"]
  events TEXT NOT NULL,
  -- sendmcp addition: only events of this domain; NULL = every domain
  domain TEXT REFERENCES domains (name) ON DELETE CASCADE,
  -- whsec_<base64>, the Svix signing secret
  secret TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'enabled' CHECK (status IN ('enabled', 'disabled')),
  created_at TEXT NOT NULL
);

CREATE TABLE webhook_deliveries (
  -- msg_<hex>, sent as svix-id
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  -- the email or received message the event is about
  subject_id TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  response_status INTEGER,
  response_body TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX webhook_deliveries_webhook ON webhook_deliveries (webhook_id, created_at DESC);
CREATE INDEX webhook_deliveries_subject ON webhook_deliveries (subject_id);
CREATE INDEX webhook_deliveries_created ON webhook_deliveries (created_at);

-- Templates (E12-02): Resend's draft and published copies, each JSON
-- {from, subject, reply_to, html, text, variables}; only the published copy sends.
CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  alias TEXT UNIQUE,
  draft TEXT NOT NULL,
  published TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
