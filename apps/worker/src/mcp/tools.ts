// MCP tools: each runs the dashboard's own routes through ToolCtx.call,
// narrowed to the projects the agent's grant allows.
import { z } from 'zod';
import {
  type ApiKey,
  type Domain,
  type DomainDetail,
  type Email,
  type Inbound,
  type LogDetail,
  type LogEntry,
  type Page,
  type Project,
  type Suppression,
  type Template,
  type TemplateDetail,
  WEBHOOK_EVENTS,
  type Webhook,
  type WebhookDetail,
} from '../../../web/src/lib/types';
import type { LogInput } from '../api/logs';
import type { AgentAuth } from '../auth/oauth';
import { type Sender, sendEmail } from '../emails/send';
import { HttpError } from '../lib/app';

/** Projects, their names and domains a restricted grant may touch; null = everything. */
export interface Allowed {
  ids: Set<string>;
  names: Set<string>;
  domains: Set<string>;
}

export interface ToolCtx {
  env: Env;
  agent: AgentAuth;
  allowed: Allowed | null;
  /** Runs a dashboard route; throws HttpError with the route's error on failure. */
  call: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  /** Adds one entry to the request log as this agent. */
  log: (
    e: Pick<LogInput, 'method' | 'path' | 'status' | 'requestBody' | 'responseBody'>,
    started: number,
  ) => Promise<void>;
}

export interface Tool {
  name: string;
  description: string;
  input: z.ZodObject;
  write?: boolean;
  run: (args: Record<string, unknown>, t: ToolCtx) => Promise<unknown>;
}

/** Logs and templates span every project, so agents limited to some projects do not get them. */
const onlyUnrestricted = (t: ToolCtx, what: string) => {
  if (t.allowed)
    throw new HttpError(
      403,
      'project_not_allowed',
      `${what} cover every project; this agent was approved for some projects only.`,
    );
};

const hidden = (what: string): never => {
  throw new HttpError(404, 'not_found', `${what} not found`);
};

/** Keeps `items` the grant may see. `of` picks the project name and/or domain of an item. */
function visible<T>(
  t: ToolCtx,
  items: T[],
  of: (x: T) => { project?: string; domain?: string | null },
) {
  const a = t.allowed;
  if (!a) return items;
  return items.filter((x) => {
    const { project, domain } = of(x);
    return (project !== undefined && a.names.has(project)) || (!!domain && a.domains.has(domain));
  });
}

const enc = encodeURIComponent;

/** A restricted grant reaches only webhooks limited to one of its domains. */
async function ownWebhook(t: ToolCtx, id: unknown) {
  const hook = await t.call<WebhookDetail>('GET', `/webhooks/${enc(String(id))}`);
  if (t.allowed && !(hook.domain && t.allowed.domains.has(hook.domain))) hidden('Webhook');
  return hook;
}

const webhookEvents = z.array(z.enum(WEBHOOK_EVENTS)).min(1);

export const tools: Tool[] = [
  {
    name: 'projects_list',
    description:
      'List projects with their domains, pause state, daily limit and emails sent in 30 days.',
    input: z.object({}),
    run: async (_, t) =>
      visible(t, await t.call<Project[]>('GET', '/projects'), (p) => ({ project: p.name })),
  },
  {
    name: 'project_update',
    description:
      'Pause or resume a project, or set its daily email limit (null removes the limit).',
    input: z.object({
      id: z.string(),
      paused: z.boolean().optional(),
      dailyLimit: z.number().int().positive().nullable().optional(),
    }),
    write: true,
    run: async ({ id, ...change }, t) => {
      if (t.allowed && !t.allowed.ids.has(String(id))) hidden('Project');
      return t.call<Project>('PATCH', `/projects/${enc(String(id))}`, change);
    },
  },
  {
    name: 'domains_list',
    description:
      'List sending domains with project, verification status and emails sent in 30 days.',
    input: z.object({}),
    run: async (_, t) =>
      visible(t, await t.call<Domain[]>('GET', '/domains'), (d) => ({ domain: d.name })),
  },
  {
    name: 'domain_get',
    description: 'One domain with its DNS records and what each one is for.',
    input: z.object({ name: z.string() }),
    run: async ({ name }, t) => {
      if (t.allowed && !t.allowed.domains.has(String(name))) hidden('Domain');
      return t.call<Domain>('GET', `/domains/${enc(String(name))}`);
    },
  },
  {
    name: 'keys_list',
    description: 'List API keys (never the secret): permission, domain limit and use count.',
    input: z.object({}),
    run: async (_, t) =>
      visible(t, await t.call<ApiKey[]>('GET', '/keys'), (k) => ({ domain: k.domain })),
  },
  {
    name: 'key_create',
    description:
      'Create an API key and return its token once. permission: full, sending or test. A sending key can be limited to one domain.',
    input: z.object({
      name: z.string(),
      permission: z.enum(['full', 'sending', 'test']),
      domain: z.string().nullable().optional(),
    }),
    write: true,
    run: async (args, t) => {
      // A key outside a domain reaches every project, so restricted agents create domain keys only.
      if (t.allowed && !(typeof args.domain === 'string' && t.allowed.domains.has(args.domain)))
        throw new HttpError(
          403,
          'project_not_allowed',
          'This agent may only create keys limited to a domain of its projects.',
        );
      return t.call<ApiKey>('POST', '/keys', args);
    },
  },
  {
    name: 'key_delete',
    description: 'Delete an API key. Apps using it stop sending at once.',
    input: z.object({ id: z.string() }),
    write: true,
    run: async ({ id }, t) => {
      if (t.allowed) {
        const keys = visible(t, await t.call<ApiKey[]>('GET', '/keys'), (k) => ({
          domain: k.domain,
        }));
        if (!keys.some((k) => k.id === id)) hidden('API key');
      }
      await t.call('DELETE', `/keys/${enc(String(id))}`);
      return { deleted: id };
    },
  },
  {
    name: 'emails_send',
    description:
      'Send one email. from must use a verified domain. Same fields as the Resend API: from, to, subject, html and/or text, cc, bcc, reply_to, tags, headers, attachments (base64 content), scheduled_at (ISO date or "in 10 minutes", up to 30 days ahead). Or template: { id (id or alias of a published template), variables: { KEY: value } } instead of html/text; the template supplies from and subject unless given.',
    input: z
      .object({
        from: z.string().optional(),
        to: z.union([z.string(), z.array(z.string())]),
        subject: z.string().optional(),
        html: z.string().optional(),
        text: z.string().optional(),
        template: z
          .object({
            id: z.string(),
            variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
          })
          .optional(),
      })
      .loose(),
    write: true,
    run: async (args, t) => {
      const sender: Sender = {
        keyId: null,
        keyName: t.agent.client,
        test: false,
        domain: null,
        projects: t.agent.projects,
      };
      const started = Date.now();
      const log = (status: number, res: unknown) =>
        t.log(
          {
            method: 'POST',
            path: '/emails',
            status,
            requestBody: JSON.stringify(args),
            responseBody: JSON.stringify(res),
          },
          started,
        );
      try {
        const res = { id: await sendEmail(t.env, sender, args) };
        await log(200, res);
        return res;
      } catch (e) {
        if (e instanceof HttpError) await log(e.status, { name: e.name, message: e.message });
        throw e;
      }
    },
  },
  {
    name: 'emails_list',
    description:
      'Recent emails, newest first. Filters: days (default 30), status (delivered, bounced, delayed, scheduled), domain, q (recipient or subject).',
    input: z.object({
      days: z.number().int().positive().max(90).optional(),
      status: z.enum(['delivered', 'bounced', 'delayed', 'scheduled']).optional(),
      domain: z.string().optional(),
      q: z.string().optional(),
    }),
    run: async (args, t) => {
      const qs = new URLSearchParams(
        Object.entries(args).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
      );
      const page = await t.call<Page<Email>>('GET', `/emails?${qs}`);
      if (!t.allowed) return page;
      // note: filters the newest 200 after the query; a project filter in SQL would page exactly.
      const items = visible(t, page.items, (e) => ({ project: e.project }));
      return { items, total: items.length };
    },
  },
  {
    name: 'email_get',
    description: 'One email with its delivery timeline and body.',
    input: z.object({ id: z.string() }),
    run: async ({ id }, t) => {
      const email = await t.call<Email>('GET', `/emails/${enc(String(id))}`);
      if (!visible(t, [email], (e) => ({ project: e.project })).length) hidden('Email');
      return email;
    },
  },
  {
    name: 'email_cancel',
    description: 'Cancel a scheduled email before it is sent.',
    input: z.object({ id: z.string() }),
    write: true,
    run: async ({ id }, t) => {
      const path = `/emails/${enc(String(id))}`;
      const email = await t.call<Email>('GET', path);
      if (!visible(t, [email], (e) => ({ project: e.project })).length) hidden('Email');
      return t.call('POST', `${path}/cancel`);
    },
  },
  {
    name: 'inbound_list',
    description:
      'Received email, newest first. address narrows to one address (test@in.example.com) or a whole receiving subdomain (in.example.com).',
    input: z.object({ address: z.string().optional() }),
    run: async ({ address }, t) => {
      const qs = address ? `?address=${enc(String(address))}` : '';
      const page = await t.call<Page<Inbound>>('GET', `/inbound${qs}`);
      if (!t.allowed) return page;
      const items = visible(t, page.items, (m) => ({ project: m.project }));
      return { items, total: items.length };
    },
  },
  {
    name: 'inbound_get',
    description: 'One received email with its text and HTML body. Marks it read.',
    input: z.object({ id: z.string() }),
    run: async ({ id }, t) => {
      const message = await t.call<Inbound>('GET', `/inbound/${enc(String(id))}`);
      if (!visible(t, [message], (m) => ({ project: m.project })).length) hidden('Message');
      return message;
    },
  },
  {
    name: 'domain_tracking',
    description:
      'Turn open and/or click tracking on or off for a domain (both start off). Opens add a 1x1 pixel, clicks route links through this Worker; they show as opened/clicked events and the email.opened/email.clicked webhooks.',
    input: z.object({
      domain: z.string(),
      open: z.boolean().optional(),
      click: z.boolean().optional(),
    }),
    write: true,
    run: async ({ domain, open, click }, t) => {
      if (t.allowed && !t.allowed.domains.has(String(domain))) hidden('Domain');
      return t.call<DomainDetail>('PATCH', `/domains/${enc(String(domain))}`, {
        openTracking: open,
        clickTracking: click,
      });
    },
  },
  {
    name: 'inbound_send_test',
    description:
      'Send a test email from a domain to its own receiving address (test@in.<domain>). It shows in inbound_list within a minute. Inbound must be on.',
    input: z.object({ domain: z.string() }),
    write: true,
    run: async ({ domain }, t) => {
      if (t.allowed && !t.allowed.domains.has(String(domain))) hidden('Domain');
      return t.call('POST', `/domains/${enc(String(domain))}/inbound/test`);
    },
  },
  {
    name: 'webhooks_list',
    description:
      'Webhooks with their endpoint, events, domain (null = every domain), on/off and last delivery.',
    input: z.object({}),
    run: async (_, t) =>
      visible(t, await t.call<Webhook[]>('GET', '/webhooks'), (w) => ({ domain: w.domain })),
  },
  {
    name: 'webhook_get',
    description:
      'One webhook with its signing secret and its last 50 deliveries: event, status, attempts, HTTP response and payload.',
    input: z.object({ id: z.string() }),
    run: ({ id }, t) => ownWebhook(t, id),
  },
  {
    name: 'webhook_create',
    description: `Create a webhook. sendmcp POSTs Resend-shaped events to endpoint (https), signed with Svix headers (svix-id, svix-timestamp, svix-signature); returns the whsec_ secret to verify them. domain limits it to one domain's events (null = every domain). Events: ${WEBHOOK_EVENTS.join(', ')}.`,
    input: z.object({
      endpoint: z.string(),
      events: webhookEvents,
      domain: z.string().nullable().optional(),
    }),
    write: true,
    run: async (args, t) => {
      if (t.allowed && !(typeof args.domain === 'string' && t.allowed.domains.has(args.domain)))
        throw new HttpError(
          403,
          'project_not_allowed',
          'This agent may only create webhooks limited to a domain of its projects.',
        );
      return t.call<WebhookDetail>('POST', '/webhooks', args);
    },
  },
  {
    name: 'webhook_update',
    description:
      'Change a webhook: endpoint, events, domain, or enabled (false pauses deliveries).',
    input: z.object({
      id: z.string(),
      endpoint: z.string().optional(),
      events: webhookEvents.optional(),
      domain: z.string().nullable().optional(),
      enabled: z.boolean().optional(),
    }),
    write: true,
    run: async ({ id, ...change }, t) => {
      await ownWebhook(t, id);
      if (
        t.allowed &&
        'domain' in change &&
        !(typeof change.domain === 'string' && t.allowed.domains.has(change.domain))
      )
        hidden('Domain');
      return t.call<WebhookDetail>('PATCH', `/webhooks/${enc(String(id))}`, change);
    },
  },
  {
    name: 'webhook_delete',
    description: 'Delete a webhook and its delivery log.',
    input: z.object({ id: z.string() }),
    write: true,
    run: async ({ id }, t) => {
      await ownWebhook(t, id);
      await t.call('DELETE', `/webhooks/${enc(String(id))}`);
      return { deleted: id };
    },
  },
  {
    name: 'webhook_replay',
    description:
      'Send one delivery again (msg_… id from webhook_get) with its original payload and svix-id.',
    input: z.object({ webhookId: z.string(), deliveryId: z.string() }),
    write: true,
    run: async ({ webhookId, deliveryId }, t) => {
      const hook = await ownWebhook(t, webhookId);
      if (!hook.deliveries.some((d) => d.id === deliveryId)) hidden('Delivery');
      return t.call('POST', `/webhooks/deliveries/${enc(String(deliveryId))}/replay`);
    },
  },
  {
    name: 'templates_list',
    description:
      'Stored email templates: name, alias, draft or published, and whether the draft has unpublished changes.',
    input: z.object({}),
    run: (_, t) => t.call<Template[]>('GET', '/templates'),
  },
  {
    name: 'template_get',
    description: 'One template (id or alias) with its draft: from, subject, html, text, variables.',
    input: z.object({ id: z.string() }),
    run: ({ id }, t) => t.call<TemplateDetail>('GET', `/templates/${enc(String(id))}`),
  },
  {
    name: 'template_save',
    description:
      'Create a template, or change the draft of one when id is given. html (and subject, text) use {{{KEY}}} placeholders; declare each in variables as { key, type: string | number, fallbackValue } (fallbackValue null = required on send). Changes send only after template_publish.',
    input: z.object({
      id: z.string().optional(),
      name: z.string().optional(),
      alias: z.string().nullable().optional(),
      from: z.string().nullable().optional(),
      subject: z.string().nullable().optional(),
      html: z.string().optional(),
      text: z.string().nullable().optional(),
      variables: z
        .array(
          z.object({
            key: z.string(),
            type: z.enum(['string', 'number']),
            fallbackValue: z.union([z.string(), z.number()]).nullable().optional(),
          }),
        )
        .optional(),
    }),
    write: true,
    run: ({ id, ...input }, t) => {
      onlyUnrestricted(t, 'Templates');
      return id
        ? t.call<TemplateDetail>('PATCH', `/templates/${enc(String(id))}`, input)
        : t.call<TemplateDetail>('POST', '/templates', input);
    },
  },
  {
    name: 'template_publish',
    description: 'Publish the draft of a template, so emails_send with this template uses it.',
    input: z.object({ id: z.string() }),
    write: true,
    run: ({ id }, t) => {
      onlyUnrestricted(t, 'Templates');
      return t.call<TemplateDetail>('POST', `/templates/${enc(String(id))}/publish`);
    },
  },
  {
    name: 'template_delete',
    description: 'Delete a template for good. Sends that name it fail afterwards.',
    input: z.object({ id: z.string() }),
    write: true,
    run: async ({ id }, t) => {
      onlyUnrestricted(t, 'Templates');
      await t.call('DELETE', `/templates/${enc(String(id))}`);
      return { deleted: id };
    },
  },
  {
    name: 'suppressions_list',
    description: 'Addresses Cloudflare will not send to, with why each was added.',
    input: z.object({}),
    run: async (_, t) => {
      const page = await t.call<Page<Suppression>>('GET', '/suppressions');
      if (!t.allowed) return page;
      const items = visible(t, page.items, (s) => ({ domain: s.domain }));
      return { items, total: items.length };
    },
  },
  {
    name: 'logs_list',
    description:
      'Recent API and MCP requests, newest first. Filters: status (errors or 2xx), source (mcp or sdk), key (key name), since (30m, 1h, 7d), q (request id or path).',
    input: z.object({
      status: z.enum(['errors', '2xx']).optional(),
      source: z.enum(['mcp', 'sdk']).optional(),
      key: z.string().optional(),
      since: z.string().optional(),
      q: z.string().optional(),
    }),
    run: async (args, t) => {
      onlyUnrestricted(t, 'Logs');
      const qs = new URLSearchParams(
        Object.entries(args).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
      );
      return t.call<Page<LogEntry>>('GET', `/logs?${qs}`);
    },
  },
  {
    name: 'logs_get',
    description: 'One logged request with its request and response bodies (secrets redacted).',
    input: z.object({ id: z.string() }),
    run: async ({ id }, t) => {
      onlyUnrestricted(t, 'Logs');
      return t.call<LogDetail>('GET', `/logs/${enc(String(id))}`);
    },
  },
  {
    name: 'quota',
    description: 'Emails sent today against the Cloudflare account daily quota.',
    input: z.object({}),
    run: (_, t) => t.call('GET', '/quota'),
  },
  {
    name: 'setup_status',
    description: 'Setup checks for this sendmcp install, each with what to do when it fails.',
    input: z.object({}),
    run: (_, t) => t.call('GET', '/setup'),
  },
];
