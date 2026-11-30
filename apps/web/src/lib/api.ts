import { mockApi } from '~/mocks/mock-api';
import type { Api } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly name: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.name ?? 'error', data.message ?? res.statusText);
  return data as T;
}

const qs = (f: object) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const enc = encodeURIComponent;

/** The Worker's dashboard API. Paths mirror the MCP tools. */
const httpApi: Api = {
  counts: () => call('GET', '/counts'),
  quota: () => call('GET', '/quota'),
  warnings: () => call('GET', '/warnings'),
  projects: () => call('GET', '/projects'),
  createProject: (input) => call('POST', '/projects', input),
  updateProject: (id, patch) => call('PATCH', `/projects/${enc(id)}`, patch),
  deleteProject: (id) => call('DELETE', `/projects/${enc(id)}`),
  emails: (f) => call('GET', `/emails${qs(f)}`),
  email: (id) => call('GET', `/emails/${enc(id)}`),
  cancelEmail: (id) => call('POST', `/emails/${enc(id)}/cancel`),
  inbound: (f) => call('GET', `/inbound${qs(f)}`),
  inboundMessage: (id) => call('GET', `/inbound/${enc(id)}`),
  domains: () => call('GET', '/domains'),
  domain: (name) => call('GET', `/domains/${enc(name)}`),
  addDomain: (name) => call('POST', '/domains', { name }),
  zones: () => call('GET', '/zones'),
  setInbound: (name, enabled) => call('PATCH', `/domains/${enc(name)}`, { inbound: enabled }),
  setTracking: (name, flags) => call('PATCH', `/domains/${enc(name)}`, flags),
  addInboundAddress: (name, address) =>
    call('POST', `/domains/${enc(name)}/inbound/addresses`, { address }),
  removeInboundAddress: (name, address) =>
    call('DELETE', `/domains/${enc(name)}/inbound/addresses/${enc(address)}`),
  sendInboundTest: (name) => call('POST', `/domains/${enc(name)}/inbound/test`),
  moveDomain: (name, projectId) => call('PATCH', `/domains/${enc(name)}`, { projectId }),
  verifyDomain: (name) => call('POST', `/domains/${enc(name)}/verify`),
  deleteDomain: (name) => call('DELETE', `/domains/${enc(name)}`),
  suppressions: (f) => call('GET', `/suppressions${qs(f)}`),
  addSuppression: (email) => call('POST', '/suppressions', { email }),
  removeSuppression: (id) => call('DELETE', `/suppressions/${enc(id)}`),
  logs: (f) => call('GET', `/logs${qs(f)}`),
  log: (id) => call('GET', `/logs/${enc(id)}`),
  keys: () => call('GET', '/keys'),
  createKey: (input) => call('POST', '/keys', input),
  revokeKey: (id) => call('DELETE', `/keys/${enc(id)}`),
  webhooks: () => call('GET', '/webhooks'),
  webhook: (id) => call('GET', `/webhooks/${enc(id)}`),
  createWebhook: (input) => call('POST', '/webhooks', input),
  updateWebhook: (id, patch) => call('PATCH', `/webhooks/${enc(id)}`, patch),
  deleteWebhook: (id) => call('DELETE', `/webhooks/${enc(id)}`),
  replayDelivery: (id) => call('POST', `/webhooks/deliveries/${enc(id)}/replay`),
  templates: () => call('GET', '/templates'),
  template: (id) => call('GET', `/templates/${enc(id)}`),
  createTemplate: (input) => call('POST', '/templates', input),
  updateTemplate: (id, patch) => call('PATCH', `/templates/${enc(id)}`, patch),
  publishTemplate: (id) => call('POST', `/templates/${enc(id)}/publish`),
  duplicateTemplate: (id) => call('POST', `/templates/${enc(id)}/duplicate`),
  deleteTemplate: (id) => call('DELETE', `/templates/${enc(id)}`),
  agents: () => call('GET', '/agents'),
  toolCalls: () => call('GET', '/agents/calls'),
  revokeAgent: (id) => call('DELETE', `/agents/${enc(id)}`),
  settings: () => call('GET', '/settings'),
  updateSettings: (patch) => call('PATCH', '/settings', patch),
  access: () => call('GET', '/access'),
  createAccessApp: () => call('POST', '/access'),
  setupChecks: () => call('GET', '/setup'),
  consent: () => call('GET', `/consent${location.search}`),
};

// Builds always talk to the Worker. `pnpm dev` runs on mock data unless VITE_DATA=live.
export const api: Api =
  import.meta.env.DEV && import.meta.env.VITE_DATA !== 'live' ? mockApi : httpApi;
