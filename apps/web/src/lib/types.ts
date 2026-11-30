// Data contract between the dashboard and the Worker API (`/api/*`).
// The mock adapter (src/mocks) and the HTTP adapter (lib/api.ts) both implement `Api`.
// Timestamps are ISO 8601 strings; rates are fractions (0.006 = 0.6%).

export type EmailStatus =
  | 'queued'
  | 'scheduled'
  | 'canceled'
  | 'sent'
  | 'delivered'
  | 'opened'
  | 'clicked'
  | 'delayed'
  | 'bounced'
  | 'complained'
  | 'failed'
  | 'suppressed';

export interface Project {
  id: string;
  name: string;
  /** first domain, '' when the project has none */
  domain: string;
  domains: string[];
  paused: boolean;
  /** null = only the Cloudflare account quota applies */
  dailyLimit: number | null;
  keys: number;
  sent30d: number;
}

export interface TimelineEvent {
  /** what happened; the UI picks the icon from it */
  type:
    | 'added'
    | 'written'
    | 'verified'
    | 'ready'
    | 'scheduled'
    | 'canceled'
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'opened'
    | 'clicked'
    | 'delayed'
    | 'bounced'
    | 'complained'
    | 'failed'
    | 'suppressed';
  label: string;
  at: string;
  detail?: string;
}

export interface Email {
  id: string;
  from: string;
  to: string;
  subject: string;
  status: EmailStatus;
  project: string;
  domain: string;
  keyName: string;
  createdAt: string;
  scheduledAt?: string;
  logId?: string;
}

export interface EmailDetail extends Email {
  events: TimelineEvent[];
  bounce?: { smtp: string; summary: string; advice: string };
  html: string;
  text: string;
}

export interface Inbound {
  id: string;
  from: string;
  to: string;
  subject: string;
  project: string;
  domain: string;
  receivedAt: string;
  unread: boolean;
}

export interface InboundDetail extends Inbound {
  /** the webhook that gets email.received; status is its last response, null before one */
  webhook: { id: string; url: string; status: number | null } | null;
  sizeBytes: number;
  text: string;
  html: string;
}

export type DomainStatus = 'verified' | 'pending' | 'failed';

export interface Domain {
  name: string;
  project: string;
  projectId: string;
  status: DomainStatus;
  /** receiving subdomain, e.g. in.shipfast.app; null when inbound is off */
  inbound: string | null;
  sent30d: number;
  bounceRate: number | null;
  createdAt: string;
}

export interface DnsRecord {
  label: string;
  type: 'TXT' | 'MX' | 'CNAME';
  name: string;
  content: string;
  status: 'verified' | 'pending' | 'off';
}

/** Emails that reached each stage on one UTC day. */
export interface DailyStat {
  date: string;
  sent: number;
  delivered: number;
  bounced: number;
  complained: number;
}

export interface DomainDetail extends Domain {
  zone: string;
  writtenBy: string;
  spamRate: number | null;
  records: DnsRecord[];
  events: TimelineEvent[];
  inboundEnabled: boolean;
  /** addresses on the receiving subdomain that reach sendmcp, e.g. test@in.shipfast.app */
  inboundAddresses: string[];
  /** the webhook that gets email.received; status is its last response, null before one */
  webhook: { id: string; url: string; status: number | null } | null;
  /** a 1x1 pixel records opens; off until the owner turns it on */
  openTracking: boolean;
  /** links go through this Worker and record clicks; off until the owner turns it on */
  clickTracking: boolean;
  /** last 30 days, oldest first */
  daily: DailyStat[];
  tls: 'opportunistic' | 'required';
  projectPaused: boolean;
}

export type SuppressionOrigin = 'bounce' | 'complaint' | 'manual';

export interface Suppression {
  id: string;
  email: string;
  origin: SuppressionOrigin;
  reason: string;
  project: string;
  domain: string;
  addedAt: string;
  emailId?: string;
  explanation?: string;
}

export interface LogEntry {
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  status: number;
  source: string;
  viaMcp: boolean;
  keyName: string | null;
  createdAt: string;
  durationMs: number;
}

export interface LogDetail extends LogEntry {
  requestBody: string;
  responseBody: string;
}

export type KeyPermission = 'sending' | 'full' | 'test';

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  permission: KeyPermission;
  domain: string | null;
  uses: number;
  lastUsedAt: string | null;
}

export interface CreatedKey extends ApiKey {
  /** the full token, returned only by createKey */
  token: string;
}

export interface Agent {
  id: string;
  client: string;
  name: string;
  scope: 'full' | 'read' | 'send';
  grantedAt: string;
  calls: number;
  lastCallAt: string | null;
}

export interface ToolCall {
  id: string;
  agentId: string;
  client: string;
  tool: string;
  args: string;
  result: string;
  ok: boolean;
  at: string;
}

/** Resend's webhook event names (E13). */
export const WEBHOOK_EVENTS = [
  'email.sent',
  'email.delivered',
  'email.delivery_delayed',
  'email.bounced',
  'email.complained',
  'email.opened',
  'email.clicked',
  'email.failed',
  'email.scheduled',
  'email.received',
  'domain.created',
  'domain.updated',
  'domain.deleted',
] as const;

export interface Webhook {
  id: string;
  endpoint: string;
  events: string[];
  /** only events of this domain; null = every domain */
  domain: string | null;
  enabled: boolean;
  createdAt: string;
  lastDelivery: {
    status: WebhookDelivery['status'];
    responseStatus: number | null;
    at: string;
  } | null;
}

export interface WebhookDelivery {
  /** msg_…, sent as the svix-id header */
  id: string;
  event: string;
  /** the email or received message the event is about */
  subjectId: string | null;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  payload: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDetail extends Webhook {
  /** whsec_…, verifies the svix-signature header */
  secret: string;
  deliveries: WebhookDelivery[];
}

export interface WebhookInput {
  endpoint: string;
  events: string[];
  domain: string | null;
}

export interface TemplateVariable {
  key: string;
  type: 'string' | 'number';
  /** used when the send gives no value; null makes the variable required */
  fallbackValue: string | number | null;
}

export interface Template {
  id: string;
  name: string;
  alias: string | null;
  /** published once at least; only a published template sends */
  status: 'draft' | 'published';
  publishedAt: string | null;
  /** the draft differs from what sends */
  unpublished: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A template with its draft content. */
export interface TemplateDetail extends Template {
  from: string | null;
  subject: string | null;
  html: string;
  text: string | null;
  variables: TemplateVariable[];
}

export interface TemplateInput {
  name: string;
  alias: string | null;
  from: string | null;
  subject: string | null;
  html: string;
  text: string | null;
  variables: TemplateVariable[];
}

export interface Quota {
  sentToday: number;
  /** Cloudflare's Email Sending daily quota; null when it could not be read. */
  dailyLimit: number | null;
}

export interface Settings {
  workerUrl: string;
  ownerEmail: string;
  teamDomain: string;
  token: { valid: boolean; permissions: string[]; zones: number };
  storage: { d1Bytes: number; r2Bytes: number };
  logRetentionDays: 7 | 30 | 90;
  deployPing: boolean;
  alerts: Alerts;
  version: string;
  latest: { version: string; note: string } | null;
}

/**
 * Bounce and complaint rates, in percent of a project's last 500 emails, that raise a warning
 * or pause the project. Checked once it has sent at least 100.
 */
export interface Alerts {
  bounceWarn: number;
  bouncePause: number;
  complaintWarn: number;
  complaintPause: number;
}

export type SettingsPatch = Partial<Pick<Settings, 'logRetentionDays' | 'deployPing' | 'alerts'>>;

/** Bounce/complaint rate over the last 500 emails of a project. */
interface Warning {
  project: string;
  domain: string;
  kind: 'bounce' | 'complaint';
  rate: number;
  level: 'warn' | 'paused';
}

export interface Counts {
  emails30d: number;
  inboundUnread: number;
  domains: number;
  suppressions: number;
  keys: number;
  agents: number;
  webhooks: number;
  templates: number;
}

export interface SetupCheck {
  id: 'plan' | 'sending' | 'token' | 'events' | 'zones';
  label: string;
  ok: boolean;
  detail: string;
  fixUrl?: string;
}

export interface AccessStatus {
  /** the deploy has an OAuth client id, so "Sign in with Cloudflare" works */
  signInReady: boolean;
  /** an owner has signed in with Cloudflare */
  signedIn: boolean;
  teamDomain: string | null;
  appCreated: boolean;
  /** masked for visitors; null before the first sign-in */
  ownerEmail: string | null;
  workerHost: string;
}

export interface ConsentRequest {
  client: string;
  redirectHost: string;
  projects: { id: string; name: string }[];
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface EmailFilter {
  status?: 'delivered' | 'bounced' | 'delayed' | 'scheduled' | undefined;
  domain?: string | undefined;
  key?: string | undefined;
  q?: string | undefined;
  days?: number | undefined;
}

export interface SuppressionFilter {
  origin?: SuppressionOrigin | undefined;
  domain?: string | undefined;
}

export interface LogFilter {
  status?: 'errors' | '2xx' | undefined;
  source?: 'mcp' | 'sdk' | undefined;
  key?: string | undefined;
  q?: string | undefined;
}

export type ProjectPatch = Partial<Pick<Project, 'name' | 'paused' | 'dailyLimit'>>;

export interface Api {
  counts(): Promise<Counts>;
  quota(): Promise<Quota>;
  warnings(): Promise<Warning[]>;
  projects(): Promise<Project[]>;
  createProject(input: { name: string; dailyLimit: number | null }): Promise<Project>;
  updateProject(id: string, patch: ProjectPatch): Promise<Project>;
  /** 409 project_has_domains while it still owns domains */
  deleteProject(id: string): Promise<void>;

  emails(f: EmailFilter): Promise<Page<Email>>;
  email(id: string): Promise<EmailDetail>;
  /** Stops a scheduled email before it is sent. */
  cancelEmail(id: string): Promise<void>;

  inbound(f: { address?: string }): Promise<Page<Inbound>>;
  inboundMessage(id: string): Promise<InboundDetail>;

  domains(): Promise<Domain[]>;
  domain(name: string): Promise<DomainDetail>;
  addDomain(name: string): Promise<DomainDetail>;
  /** Zone names in the Cloudflare account, for the Add domain picker. */
  zones(): Promise<string[]>;
  setInbound(name: string, enabled: boolean): Promise<DomainDetail>;
  setTracking(
    name: string,
    flags: { openTracking?: boolean; clickTracking?: boolean },
  ): Promise<DomainDetail>;
  addInboundAddress(name: string, address: string): Promise<DomainDetail>;
  removeInboundAddress(name: string, address: string): Promise<DomainDetail>;
  /** Mails test@ on the receiving subdomain from the domain itself (E09-04). */
  sendInboundTest(name: string): Promise<{ id: string; to: string }>;
  moveDomain(name: string, projectId: string): Promise<DomainDetail>;
  /** Re-reads the sending state from Cloudflare. */
  verifyDomain(name: string): Promise<DomainDetail>;
  /** Stops sending, removes the DNS records and the keys limited to the domain. */
  deleteDomain(name: string): Promise<void>;

  suppressions(f: SuppressionFilter): Promise<Page<Suppression>>;
  /** Account-wide: every domain stops sending to the address. */
  addSuppression(email: string): Promise<Suppression>;
  removeSuppression(id: string): Promise<void>;

  logs(f: LogFilter): Promise<Page<LogEntry>>;
  log(id: string): Promise<LogDetail>;

  keys(): Promise<ApiKey[]>;
  createKey(input: {
    name: string;
    permission: KeyPermission;
    domain: string | null;
  }): Promise<CreatedKey>;
  revokeKey(id: string): Promise<void>;

  webhooks(): Promise<Webhook[]>;
  webhook(id: string): Promise<WebhookDetail>;
  createWebhook(input: WebhookInput): Promise<WebhookDetail>;
  updateWebhook(
    id: string,
    patch: Partial<WebhookInput> & { enabled?: boolean },
  ): Promise<WebhookDetail>;
  deleteWebhook(id: string): Promise<void>;
  /** Posts a delivery again with its original payload and svix-id. */
  replayDelivery(id: string): Promise<void>;

  templates(): Promise<Template[]>;
  template(id: string): Promise<TemplateDetail>;
  createTemplate(input: TemplateInput): Promise<TemplateDetail>;
  updateTemplate(id: string, patch: Partial<TemplateInput>): Promise<TemplateDetail>;
  publishTemplate(id: string): Promise<TemplateDetail>;
  duplicateTemplate(id: string): Promise<TemplateDetail>;
  deleteTemplate(id: string): Promise<void>;

  agents(): Promise<Agent[]>;
  toolCalls(): Promise<ToolCall[]>;
  revokeAgent(id: string): Promise<void>;

  settings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;

  access(): Promise<AccessStatus>;
  createAccessApp(): Promise<AccessStatus>;
  setupChecks(): Promise<SetupCheck[]>;
  consent(): Promise<ConsentRequest>;
}
