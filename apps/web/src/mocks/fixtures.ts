import type {
  Agent,
  ApiKey,
  DailyStat,
  DnsRecord,
  Domain,
  Email,
  EmailStatus,
  Inbound,
  LogEntry,
  Project,
  Settings,
  Suppression,
  ToolCall,
} from '~/lib/types';

// Demo data for the mock dashboard. Times are relative to page load so "2 min ago" stays true.
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const at = (iso: string) => new Date(iso).toISOString();

export const WORKER_URL = 'https://mail.nexis.workers.dev';

export const projects: Project[] = [
  {
    id: 'shipfast',
    name: 'shipfast',
    domain: 'shipfast.app',
    domains: ['shipfast.app'],
    paused: false,
    dailyLimit: null,
    keys: 3,
    sent30d: 1912,
  },
  {
    id: 'tinylog',
    name: 'tinylog',
    domain: 'tinylog.dev',
    domains: ['tinylog.dev'],
    dailyLimit: null,
    paused: false,
    keys: 1,
    sent30d: 318,
  },
  {
    id: 'notes',
    name: 'notes',
    domain: 'notes.cafe',
    domains: ['notes.cafe'],
    dailyLimit: null,
    paused: true,
    keys: 1,
    sent30d: 0,
  },
  {
    id: 'ranobe',
    name: 'ranobe',
    domain: 'ranobe.io',
    domains: ['ranobe.io'],
    dailyLimit: null,
    paused: false,
    keys: 1,
    sent30d: 188,
  },
];
const domainOf = (project: string) => projects.find((p) => p.id === project)?.domain ?? project;

const seed: [string, EmailStatus, string, string, string, number][] = [
  ['jane.doe@example.com', 'delivered', 'Your magic link', 'shipfast', 'Prod', 2],
  ['m.kowalski@example.pl', 'opened', 'Welcome to tinylog', 'tinylog', 'tinylog prod', 9],
  ['ops@acme.example', 'bounced', 'Invoice #1042', 'shipfast', 'Billing', 14],
  ['li.wei@example.cn', 'delayed', 'Reset your password', 'notes', 'Prod', 22],
  ['sam@example.co', 'delivered', 'Your weekly digest', 'ranobe', 'Digest', 60],
  ['tom@example.net', 'scheduled', 'Trial ends tomorrow', 'shipfast', 'Prod', 90],
  ['ana@example.es', 'clicked', 'Confirm your email', 'tinylog', 'tinylog prod', 120],
  ['bob@old-domain.example', 'suppressed', 'Your magic link', 'shipfast', 'Prod', 180],
  ['kai@example.de', 'complained', 'Your weekly digest', 'ranobe', 'Digest', 300],
  ['eva@example.se', 'delivered', 'New login from Chrome', 'notes', 'Prod', 360],
];
const filler = ['delivered', 'delivered', 'opened', 'delivered', 'clicked', 'bounced'] as const;
export const emails: Email[] = [
  ...seed.map(([to, status, subject, project, keyName, min], i) => ({
    id: `em_8f2k${i}x`,
    from: `${project} <hello@${domainOf(project)}>`,
    to,
    subject,
    status,
    project,
    domain: domainOf(project),
    keyName,
    createdAt: ago(min),
    ...(status === 'scheduled' ? { scheduledAt: new Date(now + 20 * 3600_000).toISOString() } : {}),
    logId: `req_7Hq2${i}`,
  })),
  ...Array.from({ length: 50 }, (_, i): Email => {
    const project = projects[i % 4]?.id ?? 'shipfast';
    return {
      id: `em_${(1000 + i).toString(36)}q`,
      from: `${project} <hello@${domainOf(project)}>`,
      to: `user${i}@example.com`,
      subject: ['Your magic link', 'Receipt', 'Welcome aboard', 'Weekly digest'][i % 4] ?? '',
      status: filler[i % filler.length] ?? 'delivered',
      project,
      domain: domainOf(project),
      keyName: 'Prod',
      createdAt: ago(400 + i * 37),
    };
  }),
];
export const EMAILS_TOTAL_30D = 2418;

export const inbound: Inbound[] = [
  [
    'customer@example.com',
    'support@in.shipfast.app',
    'Can’t log in after reset',
    'shipfast',
    4,
    true,
  ],
  ['noreply@stripe.example', 'billing@in.shipfast.app', 'Payout sent', 'shipfast', 60, true],
  ['reader@example.jp', 'hello@in.tinylog.dev', 'Feature request: tags', 'tinylog', 180, true],
  ['partner@example.io', 'support@in.shipfast.app', 'Re: API limits', 'shipfast', 1500, false],
].map(([from, to, subject, project, min, unread], i) => ({
  id: `in_3k9a${i}`,
  from: from as string,
  to: to as string,
  subject: subject as string,
  project: project as string,
  domain: domainOf(project as string),
  receivedAt: ago(min as number),
  unread: unread as boolean,
}));

export const domains: Domain[] = [
  {
    name: 'shipfast.app',
    project: 'shipfast',
    projectId: 'shipfast',
    status: 'verified',
    inbound: 'in.shipfast.app',
    sent30d: 1912,
    bounceRate: 0.006,
    createdAt: at('2026-11-21T14:02:00Z'),
  },
  {
    name: 'tinylog.dev',
    project: 'tinylog',
    projectId: 'tinylog',
    status: 'verified',
    inbound: 'in.tinylog.dev',
    sent30d: 318,
    bounceRate: 0.003,
    createdAt: at('2026-11-21T16:40:00Z'),
  },
  {
    name: 'notes.cafe',
    project: 'notes',
    projectId: 'notes',
    status: 'pending',
    inbound: null,
    sent30d: 0,
    bounceRate: null,
    createdAt: ago(12),
  },
  {
    name: 'ranobe.io',
    project: 'ranobe',
    projectId: 'ranobe',
    status: 'verified',
    inbound: null,
    sent30d: 188,
    bounceRate: 0.021,
    createdAt: at('2026-11-22T09:15:00Z'),
  },
];

/** 30 days spreading `total` sends with a weekday rhythm, a few bounces and a rare complaint. */
export const daily = (total: number): DailyStat[] =>
  Array.from({ length: 30 }, (_, i) => {
    const sent = Math.round((total / 30) * (1 + 0.6 * Math.sin(i * 0.9)));
    const bounced = i % 4 === 1 ? Math.ceil(sent * 0.03) : 0;
    return {
      date: new Date(now - (29 - i) * 86_400_000).toISOString().slice(0, 10),
      sent,
      delivered: sent - bounced,
      bounced,
      complained: i === 17 && sent ? 1 : 0,
    };
  });

export const records = (domain: string, pending: boolean): DnsRecord[] => [
  {
    label: 'DKIM',
    type: 'TXT',
    name: 'cf._domainkey',
    content: 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC',
    status: pending ? 'pending' : 'verified',
  },
  {
    label: 'SPF',
    type: 'TXT',
    name: 'send',
    content: 'v=spf1 include:_spf.mx.cloudflare.net ~all',
    status: pending ? 'pending' : 'verified',
  },
  {
    label: 'Return path',
    type: 'MX',
    name: 'send',
    content: 'route1.mx.cloudflare.net (10)',
    status: pending ? 'pending' : 'verified',
  },
  {
    label: 'DMARC',
    type: 'TXT',
    name: '_dmarc',
    content: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
    status: pending ? 'pending' : 'verified',
  },
  {
    label: 'Inbound',
    type: 'MX',
    name: 'in',
    content: 'route2.mx.cloudflare.net (20)',
    status: pending ? 'pending' : 'verified',
  },
  { label: 'Tracking', type: 'CNAME', name: 't', content: 'mail.nexis.workers.dev', status: 'off' },
];

export const suppressions: Suppression[] = [
  {
    id: 'sup_1',
    email: 'ops@acme.example',
    origin: 'bounce',
    reason: '550 5.1.1 The email account that you tried to reach does not exist',
    project: 'shipfast',
    domain: 'shipfast.app',
    addedAt: ago(14),
    emailId: 'em_8f2k2x',
    explanation:
      'Permanent failure: the receiving server says this address does not exist. Remove it from your user records. Removing the suppression will only cause another bounce.',
  },
  {
    id: 'sup_2',
    email: 'kai@example.de',
    origin: 'complaint',
    reason: 'Marked as spam (feedback loop)',
    project: 'ranobe',
    domain: 'ranobe.io',
    addedAt: ago(300),
    emailId: 'em_8f2k8x',
    explanation:
      'The recipient pressed “Report spam”. Do not email them again; check that the digest has a working unsubscribe link.',
  },
  {
    id: 'sup_3',
    email: 'bob@old-domain.example',
    origin: 'bounce',
    reason: '550 5.4.1 Recipient address rejected: Access denied',
    project: 'shipfast',
    domain: 'shipfast.app',
    addedAt: at('2026-11-20T10:00:00Z'),
  },
  {
    id: 'sup_4',
    email: 'test@mailinator.example',
    origin: 'manual',
    reason: 'Added by Claude Code: disposable address',
    project: 'tinylog',
    domain: 'tinylog.dev',
    addedAt: at('2026-11-19T10:00:00Z'),
  },
  {
    id: 'sup_5',
    email: 'info@full-box.example',
    origin: 'bounce',
    reason: '552 5.2.2 Mailbox full',
    project: 'notes',
    domain: 'notes.cafe',
    addedAt: at('2026-11-18T10:00:00Z'),
  },
];
export const SUPPRESSIONS_TOTAL = 17;

export const logs: LogEntry[] = (
  [
    ['POST', '/emails', 200, 'resend-node 4.1', false, 'Prod', 2],
    ['POST', '/emails', 422, 'resend-node 4.1', false, 'Billing', 14],
    ['GET', '/emails/em_8f2k2x', 200, 'Claude Code', true, null, 15],
    ['POST', '/domains', 201, 'Claude Code', true, null, 16],
    ['POST', '/emails/batch', 501, 'resend-python 2.4', false, 'Digest', 60],
    ['POST', '/emails', 429, 'curl 8.7', false, 'Prod', 120],
    ['GET', '/emails/receiving', 200, 'Cursor', true, null, 180],
    ['POST', '/emails', 401, 'resend-node 4.1', false, null, 240],
  ] as const
).map(([method, path, status, source, viaMcp, keyName, min], i) => ({
  id: `req_7Hq2${i}`,
  method,
  path,
  status,
  source,
  viaMcp,
  keyName,
  createdAt: ago(min),
  durationMs: 40 + ((i * 37) % 90),
}));

export const keys: ApiKey[] = [
  {
    id: 'key_1',
    name: 'Prod',
    prefix: 'sm_live_8kq2',
    permission: 'sending',
    domain: 'shipfast.app',
    uses: 1402,
    lastUsedAt: ago(2),
  },
  {
    id: 'key_2',
    name: 'Billing',
    prefix: 'sm_live_3ma9',
    permission: 'sending',
    domain: 'shipfast.app',
    uses: 211,
    lastUsedAt: ago(14),
  },
  {
    id: 'key_3',
    name: 'tinylog prod',
    prefix: 'sm_live_p0x1',
    permission: 'sending',
    domain: 'tinylog.dev',
    uses: 318,
    lastUsedAt: ago(9),
  },
  {
    id: 'key_4',
    name: 'Digest',
    prefix: 'sm_live_77fe',
    permission: 'sending',
    domain: 'ranobe.io',
    uses: 188,
    lastUsedAt: ago(60),
  },
  {
    id: 'key_5',
    name: 'Admin',
    prefix: 'sm_live_q1lz',
    permission: 'full',
    domain: null,
    uses: 44,
    lastUsedAt: at('2026-11-21T12:00:00Z'),
  },
  {
    id: 'key_6',
    name: 'CI tests',
    prefix: 'sm_test_c8v3',
    permission: 'test',
    domain: null,
    uses: 1020,
    lastUsedAt: ago(1500),
  },
];

export const agents: Agent[] = [
  {
    id: 'ag_1',
    client: 'claude',
    name: 'Claude Code',
    scope: 'full',
    grantedAt: at('2026-11-21T13:58:00Z'),
    calls: 146,
    lastCallAt: ago(15),
  },
  {
    id: 'ag_2',
    client: 'cursor',
    name: 'Cursor',
    scope: 'send',
    grantedAt: at('2026-11-22T08:30:00Z'),
    calls: 23,
    lastCallAt: ago(180),
  },
  {
    id: 'ag_3',
    client: 'codex',
    name: 'Codex CLI',
    scope: 'send',
    grantedAt: at('2026-11-22T19:10:00Z'),
    calls: 9,
    lastCallAt: ago(2900),
  },
  {
    id: 'ag_4',
    client: 'GitHub Copilot',
    name: 'Copilot in VS Code',
    scope: 'read',
    grantedAt: at('2026-11-23T07:45:00Z'),
    calls: 0,
    lastCallAt: null,
  },
];

export const toolCalls: ToolCall[] = (
  [
    ['ag_1', 'claude', 'bounce_explain', '{ email_id: "em_8f2k2x" }', 'ok', true, 15],
    ['ag_1', 'claude', 'domains_add', '{ name: "notes.cafe" }', 'ok', true, 16],
    ['ag_1', 'claude', 'domains_verify', '"notes.cafe"', 'pending DNS', false, 12],
    ['ag_2', 'cursor', 'inbound_list', '{ unread: true }', 'ok', true, 180],
    ['ag_1', 'claude', 'emails_send_test', '{ to: "me", domain: "tinylog.dev" }', 'ok', true, 2900],
  ] as const
).map(([agentId, client, tool, args, result, ok, min], i) => ({
  id: `tc_${i}`,
  agentId,
  client,
  tool,
  args,
  result,
  ok,
  at: ago(min),
}));

export const settings: Settings = {
  workerUrl: WORKER_URL,
  ownerEmail: 'you@example.com',
  teamDomain: 'nexis.cloudflareaccess.com',
  token: {
    valid: true,
    permissions: [
      'Zone DNS Edit',
      'Email Sending Edit',
      'Email Routing Edit',
      'Access: Apps and Policies Edit',
    ],
    zones: 4,
  },
  storage: { d1Bytes: 41 * 1024 ** 2, r2Bytes: 380 * 1024 ** 2 },
  logRetentionDays: 30,
  deployPing: true,
  alerts: { bounceWarn: 2, bouncePause: 5, complaintWarn: 0.1, complaintPause: 0.3 },
  version: '0.3.1',
  latest: { version: '0.4.0', note: 'batch sending and webhooks' },
};

export const MAIL_HTML =
  '<p>Hi there,</p><p>Click the button below to continue. The link expires in 15 minutes.</p><p><a href="#">Continue</a></p><p style="font-size:11px;color:#888">If you did not ask for this, ignore this email.</p>';
export const INBOUND_TEXT =
  'Hello,\n\nI reset my password but the new one isn’t accepted. I tried twice from Safari. Can you help?\n\nThanks,\nAlex';
