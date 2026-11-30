import type {
  Api,
  DomainDetail,
  Email,
  EmailDetail,
  Page,
  TemplateDetail,
  TimelineEvent,
  WebhookDetail,
} from '~/lib/types';
import * as F from './fixtures';

// In-memory Api for development and demos. `?day1` in the URL starts from a fresh install
// (nothing sent, no domains), the state the empty screens are designed for.
const day1 = typeof location !== 'undefined' && new URLSearchParams(location.search).has('day1');

const WELCOME: TemplateDetail = {
  id: 'tpl_welcome',
  name: 'Welcome',
  alias: 'welcome',
  status: 'published',
  publishedAt: '2026-11-20T10:00:00Z',
  unpublished: false,
  createdAt: '2026-11-18T09:00:00Z',
  updatedAt: '2026-11-20T10:00:00Z',
  from: 'Shipfast <hello@shipfast.app>',
  subject: 'Welcome, {{{NAME}}}',
  html: '<h1>Hi {{{NAME}}}</h1><p>Your trial has {{{DAYS}}} days left.</p>',
  text: null,
  variables: [
    { key: 'NAME', type: 'string', fallbackValue: null },
    { key: 'DAYS', type: 'number', fallbackValue: 14 },
  ],
};

const db = {
  projects: day1 ? [] : structuredClone(F.projects),
  emails: day1 ? [] : F.emails,
  inbound: day1 ? [] : structuredClone(F.inbound),
  domains: day1 ? [] : structuredClone(F.domains),
  suppressions: day1 ? [] : [...F.suppressions],
  logs: day1 ? [] : F.logs,
  keys: day1 ? [] : [...F.keys],
  webhooks: [] as WebhookDetail[],
  templates: (day1 ? [] : [WELCOME]) as TemplateDetail[],
  agents: day1 ? [] : [...F.agents],
  toolCalls: day1 ? [] : F.toolCalls,
  settings: structuredClone(F.settings),
  inboundOn: new Set(F.domains.filter((d) => d.inbound).map((d) => d.name)),
  inboundAddrs: new Map<string, string[]>(),
  tracking: new Map<string, { openTracking: boolean; clickTracking: boolean }>(),
};

const wait = <T>(v: T, ms = 120): Promise<T> => new Promise((r) => setTimeout(() => r(v), ms));
const page = <T>(items: T[], total = items.length): Page<T> => ({
  items: items.slice(0, 50),
  total,
});
const notFound = (what: string) => Promise.reject(new Error(`${what} not found`));
const has = (s: string, q?: string) => !q || s.toLowerCase().includes(q.toLowerCase());

function emailEvents(e: Email): TimelineEvent[] {
  const t0 = e.createdAt;
  const sent: TimelineEvent = { type: 'sent', label: 'Sent', at: t0 };
  switch (e.status) {
    case 'bounced':
      return [
        sent,
        { type: 'bounced', label: 'Bounced', at: t0, detail: 'gmail-smtp-in.l.google.com' },
        { type: 'suppressed', label: 'Suppressed', at: t0 },
      ];
    case 'complained':
      return [
        sent,
        { type: 'delivered', label: 'Delivered', at: t0 },
        { type: 'complained', label: 'Marked as spam', at: t0 },
      ];
    case 'delayed':
      return [
        sent,
        { type: 'delayed', label: 'Delayed', at: t0, detail: '421 4.7.0 Try again later' },
      ];
    case 'scheduled':
    case 'queued':
      return [];
    case 'suppressed':
      return [{ type: 'suppressed', label: 'Not sent: address is suppressed', at: t0 }];
    default:
      return [
        sent,
        { type: 'delivered', label: 'Delivered', at: t0, detail: '250 2.0.0 OK' },
        ...(e.status === 'opened' || e.status === 'clicked'
          ? [{ type: 'opened' as const, label: 'Opened', at: t0 }]
          : []),
      ];
  }
}

export const mockApi: Api = {
  counts: () =>
    wait({
      emails30d: day1 ? 0 : F.EMAILS_TOTAL_30D,
      inboundUnread: db.inbound.filter((m) => m.unread).length,
      domains: db.domains.length,
      suppressions: day1
        ? 0
        : F.SUPPRESSIONS_TOTAL - F.suppressions.length + db.suppressions.length,
      keys: db.keys.length,
      webhooks: db.webhooks.length,
      templates: db.templates.length,
      agents: db.agents.length,
    }),
  quota: () =>
    wait({
      sentToday: day1 ? 0 : 212,
      dailyLimit: 1000,
    }),
  warnings: () =>
    wait(
      day1
        ? []
        : [
            {
              project: 'ranobe',
              domain: 'ranobe.io',
              kind: 'bounce' as const,
              rate: 0.021,
              level: 'warn' as const,
            },
          ],
    ),
  projects: () =>
    wait(
      db.projects.map((p) => ({
        ...p,
        domains: db.domains.filter((d) => d.projectId === p.id).map((d) => d.name),
      })),
    ),
  createProject: ({ name, dailyLimit }) => {
    if (db.projects.some((p) => p.name === name))
      return Promise.reject(new Error(`Project ${name} already exists`));
    const p = {
      id: `prj_${crypto.randomUUID().slice(0, 8)}`,
      name,
      domain: '',
      domains: [],
      paused: false,
      dailyLimit,
      keys: 0,
      sent30d: 0,
    };
    db.projects = [...db.projects, p];
    return wait(p);
  },
  updateProject: (id, patch) => {
    const p = db.projects.find((x) => x.id === id);
    if (!p) return notFound('Project');
    Object.assign(p, patch);
    return wait({ ...p });
  },
  deleteProject: (id) => {
    const p = db.projects.find((x) => x.id === id);
    if (!p) return notFound('Project');
    const owned = db.domains.filter((d) => d.projectId === id);
    if (owned.length)
      return Promise.reject(
        new Error(
          `Move or delete ${owned.map((d) => d.name).join(', ')} before deleting ${p.name}`,
        ),
      );
    db.projects = db.projects.filter((x) => x.id !== id);
    return wait(undefined);
  },

  emails: (f) => {
    const since = Date.now() - (f.days ?? 30) * 86_400_000;
    const items = db.emails.filter(
      (e) =>
        (!f.status || e.status === f.status) &&
        (!f.domain || e.domain === f.domain) &&
        (!f.key || e.keyName === f.key) &&
        (has(e.to, f.q) || has(e.id, f.q)) &&
        (e.status === 'scheduled' || Date.parse(e.createdAt) >= since),
    );
    const filtered = f.status || f.domain || f.key || f.q || f.days;
    return wait(page(items, filtered ? items.length : day1 ? 0 : F.EMAILS_TOTAL_30D));
  },
  cancelEmail: (id) => {
    const e = db.emails.find((x) => x.id === id);
    if (e?.status === 'scheduled') e.status = 'canceled';
    return wait(undefined);
  },
  email: (id) => {
    const e = db.emails.find((x) => x.id === id);
    if (!e) return notFound('Email');
    const d: EmailDetail = {
      ...e,
      events: emailEvents(e),
      html: F.MAIL_HTML,
      text: 'Hi there,\n\nOpen this link to continue. It expires in 15 minutes.',
      ...(e.status === 'bounced'
        ? {
            bounce: {
              smtp: '550 5.1.1 The email account that you tried to reach does not exist',
              summary: 'Hard bounce: the mailbox does not exist.',
              advice:
                'Address added to suppressions. Fix the address in your records; retrying will not help.',
            },
          }
        : {}),
    };
    return wait(d);
  },

  inbound: (f) => wait(page(db.inbound.filter((m) => !f.address || m.to === f.address))),
  inboundMessage: (id) => {
    const m = db.inbound.find((x) => x.id === id);
    if (!m) return notFound('Message');
    m.unread = false;
    return wait({
      ...m,
      webhook: { id: 'wh_1', url: `https://${m.domain}/api/inbound`, status: 200 },
      sizeBytes: 14_200,
      text: F.INBOUND_TEXT,
      html: `<p>${F.INBOUND_TEXT.replaceAll('\n\n', '</p><p>').replaceAll('\n', '<br>')}</p>`,
    });
  },

  domains: () => wait(db.domains),
  domain: (name) => {
    const d = db.domains.find((x) => x.name === name);
    if (!d) return notFound('Domain');
    const pending = d.status === 'pending';
    const detail: DomainDetail = {
      ...d,
      zone: d.name,
      writtenBy: 'Claude Code',
      spamRate: pending ? null : 0.0002,
      records: F.records(d.name, pending),
      events: [
        { type: 'added', label: 'Domain added', at: d.createdAt, detail: 'Claude Code' },
        {
          type: 'written',
          label: '6 records written to zone',
          at: d.createdAt,
          detail: 'Cloudflare API',
        },
        ...(pending
          ? []
          : [
              { type: 'verified' as const, label: 'DNS verified', at: d.createdAt },
              { type: 'ready' as const, label: 'Ready to send', at: d.createdAt },
            ]),
      ],
      inboundEnabled: db.inboundOn.has(d.name),
      inboundAddresses: db.inboundOn.has(d.name)
        ? (db.inboundAddrs.get(d.name) ?? [`test@in.${d.name}`])
        : [],
      webhook: d.inbound ? { id: 'wh_1', url: `https://${d.name}/api/inbound`, status: 200 } : null,
      ...(db.tracking.get(d.name) ?? { openTracking: false, clickTracking: false }),
      daily: F.daily(d.sent30d),
      tls: 'opportunistic',
      projectPaused: db.projects.find((p) => p.id === d.projectId)?.paused ?? false,
    };
    return wait(detail);
  },
  zones: () => wait(['notes.cafe', 'ranobe.io', 'shipfast.app', 'tinylog.dev']),
  addDomain: (name) => {
    if (db.domains.some((d) => d.name === name))
      return Promise.reject(new Error(`${name} is already added`));
    db.domains = [
      ...db.domains,
      {
        name,
        project: db.projects[0]?.name ?? name,
        projectId: db.projects[0]?.id ?? name,
        status: 'pending',
        inbound: null,
        sent30d: 0,
        bounceRate: null,
        createdAt: new Date().toISOString(),
      },
    ];
    return mockApi.domain(name);
  },
  moveDomain: (name, projectId) => {
    const d = db.domains.find((x) => x.name === name);
    const p = db.projects.find((x) => x.id === projectId);
    if (!d) return notFound('Domain');
    if (!p) return notFound('Project');
    d.projectId = p.id;
    d.project = p.name;
    return mockApi.domain(name);
  },
  verifyDomain: (name) => mockApi.domain(name),
  deleteDomain: (name) => {
    db.domains = db.domains.filter((d) => d.name !== name);
    db.keys = db.keys.filter((k) => k.domain !== name);
    return wait(undefined);
  },
  setTracking: (name, flags) => {
    const was = db.tracking.get(name) ?? { openTracking: false, clickTracking: false };
    db.tracking.set(name, { ...was, ...flags });
    return mockApi.domain(name);
  },
  setInbound: (name, enabled) => {
    if (enabled) db.inboundOn.add(name);
    else db.inboundOn.delete(name);
    return mockApi.domain(name);
  },
  addInboundAddress: (name, address) => {
    const list = db.inboundAddrs.get(name) ?? [`test@in.${name}`];
    db.inboundAddrs.set(name, [...list, `${address.split('@')[0]}@in.${name}`]);
    return mockApi.domain(name);
  },
  sendInboundTest: (name) => {
    const d = db.domains.find((x) => x.name === name);
    if (!d) return notFound('Domain');
    const to = (db.inboundAddrs.get(name) ?? [`test@in.${name}`])[0] ?? `test@in.${name}`;
    db.inbound.unshift({
      id: crypto.randomUUID(),
      from: `sendmcp <test@${name}>`,
      to,
      subject: 'sendmcp inbound test',
      project: d.project,
      domain: name,
      receivedAt: new Date().toISOString(),
      unread: true,
    });
    return wait({ id: crypto.randomUUID(), to });
  },
  removeInboundAddress: (name, address) => {
    const list = db.inboundAddrs.get(name) ?? [`test@in.${name}`];
    db.inboundAddrs.set(
      name,
      list.filter((a) => a !== address),
    );
    return mockApi.domain(name);
  },

  suppressions: (f) => {
    const items = db.suppressions.filter(
      (s) => (!f.origin || s.origin === f.origin) && (!f.domain || s.domain === f.domain),
    );
    const total =
      f.origin || f.domain
        ? items.length
        : day1
          ? 0
          : F.SUPPRESSIONS_TOTAL - F.suppressions.length + items.length;
    return wait(page(items, total));
  },
  addSuppression: (email) => {
    const s = {
      id: crypto.randomUUID(),
      email,
      origin: 'manual' as const,
      reason: 'Added manually',
      project: '',
      domain: '',
      addedAt: new Date().toISOString(),
    };
    db.suppressions.unshift(s);
    return wait(s);
  },
  removeSuppression: (id) => {
    db.suppressions = db.suppressions.filter((s) => s.id !== id);
    return wait(undefined);
  },

  logs: (f) =>
    wait(
      page(
        db.logs.filter(
          (l) =>
            (!f.status || (f.status === 'errors' ? l.status >= 400 : l.status < 300)) &&
            (!f.source || (f.source === 'mcp') === l.viaMcp) &&
            (!f.key || l.keyName === f.key) &&
            has(l.id, f.q),
        ),
      ),
    ),
  log: (id) => {
    const l = db.logs.find((x) => x.id === id);
    if (!l) return notFound('Request');
    const invalid = l.status === 422;
    return wait({
      ...l,
      requestBody: JSON.stringify(
        {
          from: 'Billing <billing@shipfast.app>',
          to: ['ops@acme.example'],
          subject: 'Invoice #1042',
          html: '<p>…</p>',
          ...(invalid ? { scheduled_at: 'tomorrow 9am' } : {}),
        },
        null,
        2,
      ),
      responseBody: JSON.stringify(
        l.status < 300
          ? { id: 'em_8f2k2x' }
          : {
              name: invalid ? 'validation_error' : 'error',
              message: invalid ? 'scheduled_at must be ISO 8601' : `HTTP ${l.status}`,
            },
        null,
        2,
      ),
    });
  },

  keys: () => wait(db.keys),
  createKey: (input) => {
    const token = `sm_${input.permission === 'test' ? 'test' : 'live'}_${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
    const k = {
      id: `key_${db.keys.length + 1}`,
      ...input,
      prefix: token.slice(0, 12),
      uses: 0,
      lastUsedAt: null,
    };
    db.keys = [k, ...db.keys];
    return wait({ ...k, token }, 300);
  },
  revokeKey: (id) => {
    db.keys = db.keys.filter((k) => k.id !== id);
    return wait(undefined);
  },

  webhooks: () => wait(db.webhooks.map(({ secret, deliveries, ...w }) => w)),
  webhook: (id) => {
    const w = db.webhooks.find((x) => x.id === id);
    return w ? wait(structuredClone(w)) : notFound('Webhook');
  },
  createWebhook: (input) => {
    const w: WebhookDetail = {
      id: crypto.randomUUID(),
      ...input,
      enabled: true,
      createdAt: new Date().toISOString(),
      lastDelivery: null,
      secret: `whsec_${btoa(crypto.randomUUID()).slice(0, 32)}`,
      deliveries: [],
    };
    db.webhooks = [w, ...db.webhooks];
    return wait(structuredClone(w), 300);
  },
  updateWebhook: (id, patch) => {
    const w = db.webhooks.find((x) => x.id === id);
    if (!w) return notFound('Webhook');
    Object.assign(w, patch);
    return wait(structuredClone(w));
  },
  deleteWebhook: (id) => {
    db.webhooks = db.webhooks.filter((w) => w.id !== id);
    return wait(undefined);
  },
  replayDelivery: () => wait(undefined),

  templates: () => wait(db.templates.map(({ from, subject, html, text, variables, ...t }) => t)),
  template: (id) => {
    const t = db.templates.find((x) => x.id === id || x.alias === id);
    return t ? wait(structuredClone(t)) : notFound('Template');
  },
  createTemplate: (input) => {
    const at = new Date().toISOString();
    const t: TemplateDetail = {
      id: crypto.randomUUID(),
      ...input,
      status: 'draft',
      publishedAt: null,
      unpublished: true,
      createdAt: at,
      updatedAt: at,
    };
    db.templates = [t, ...db.templates];
    return wait(structuredClone(t), 300);
  },
  updateTemplate: (id, patch) => {
    const t = db.templates.find((x) => x.id === id);
    if (!t) return notFound('Template');
    Object.assign(t, patch, { unpublished: true, updatedAt: new Date().toISOString() });
    return wait(structuredClone(t));
  },
  publishTemplate: (id) => {
    const t = db.templates.find((x) => x.id === id);
    if (!t) return notFound('Template');
    const at = new Date().toISOString();
    Object.assign(t, { status: 'published', publishedAt: at, unpublished: false, updatedAt: at });
    return wait(structuredClone(t));
  },
  duplicateTemplate: (id) => {
    const t = db.templates.find((x) => x.id === id);
    if (!t) return notFound('Template');
    const at = new Date().toISOString();
    const copy: TemplateDetail = {
      ...structuredClone(t),
      id: crypto.randomUUID(),
      name: `${t.name} (copy)`,
      alias: null,
      status: 'draft',
      publishedAt: null,
      unpublished: true,
      createdAt: at,
      updatedAt: at,
    };
    db.templates = [copy, ...db.templates];
    return wait(structuredClone(copy));
  },
  deleteTemplate: (id) => {
    db.templates = db.templates.filter((t) => t.id !== id);
    return wait(undefined);
  },

  agents: () => wait(db.agents),
  toolCalls: () => wait(db.toolCalls),
  revokeAgent: (id) => {
    db.agents = db.agents.filter((a) => a.id !== id);
    return wait(undefined);
  },

  settings: () => wait(db.settings),
  updateSettings: (patch) => {
    Object.assign(db.settings, patch);
    return wait({ ...db.settings });
  },

  access: () =>
    wait({
      signInReady: true,
      signedIn: false,
      teamDomain: F.settings.teamDomain,
      appCreated: false,
      ownerEmail: F.settings.ownerEmail,
      workerHost: new URL(F.WORKER_URL).host,
    }),
  createAccessApp: () =>
    wait(
      {
        signInReady: true,
        signedIn: true,
        teamDomain: F.settings.teamDomain,
        appCreated: true,
        ownerEmail: F.settings.ownerEmail,
        workerHost: new URL(F.WORKER_URL).host,
      },
      600,
    ),
  setupChecks: () =>
    wait([
      {
        id: 'plan',
        label: 'Workers Paid',
        ok: true,
        detail: 'Needed for Queues and the Email Sending binding',
      },
      {
        id: 'sending',
        label: 'Email Sending',
        ok: true,
        detail: 'Turned on for this account · daily quota 1,000',
      },
      {
        id: 'events',
        label: 'Delivery events',
        ok: true,
        detail: 'Delivered, bounced and complaint events reach sendmcp',
      },
      {
        id: 'token',
        label: 'API token',
        ok: false,
        detail:
          'Missing Zone DNS Edit. Without it sendmcp cannot write DKIM, SPF and DMARC, and your agent will have to paste records by hand.',
        fixUrl: 'https://dash.cloudflare.com/profile/api-tokens',
      },
      {
        id: 'zones',
        label: 'Zones',
        ok: true,
        detail: '4 visible: shipfast.app, tinylog.dev, notes.cafe, ranobe.io',
      },
    ]),
  consent: () =>
    wait({
      client: 'Claude Code',
      redirectHost: 'localhost:53682',
      projects: F.projects.map((p) => ({ id: p.id, name: p.name })),
    }),
};
