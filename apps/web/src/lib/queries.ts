import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import type {
  EmailFilter,
  KeyPermission,
  LogFilter,
  ProjectPatch,
  SettingsPatch,
  SuppressionFilter,
  TemplateInput,
  WebhookInput,
} from './types';

// Every server read and write the screens use. Screens never call `api` directly.

const qk = {
  counts: ['counts'] as const,
  quota: ['quota'] as const,
  warnings: ['warnings'] as const,
  projects: ['projects'] as const,
  emails: (f: EmailFilter) => ['emails', f] as const,
  email: (id: string) => ['email', id] as const,
  inbound: (address?: string) => ['inbound', address ?? null] as const,
  inboundMessage: (id: string) => ['inbound-message', id] as const,
  domains: ['domains'] as const,
  zones: ['zones'] as const,
  domain: (name: string) => ['domain', name] as const,
  suppressions: (f: SuppressionFilter) => ['suppressions', f] as const,
  logs: (f: LogFilter) => ['logs', f] as const,
  log: (id: string) => ['log', id] as const,
  keys: ['keys'] as const,
  webhooks: ['webhooks'] as const,
  webhook: (id: string) => ['webhook', id] as const,
  templates: ['templates'] as const,
  template: (id: string) => ['template', id] as const,
  agents: ['agents'] as const,
  toolCalls: ['tool-calls'] as const,
  settings: ['settings'] as const,
  access: ['access'] as const,
  setupChecks: ['setup-checks'] as const,
  consent: ['consent'] as const,
};

const opt = (id: string | undefined) => ({ enabled: Boolean(id) });

export const useCounts = () => useQuery({ queryKey: qk.counts, queryFn: api.counts });
export const useQuota = () => useQuery({ queryKey: qk.quota, queryFn: api.quota });
export const useWarnings = () => useQuery({ queryKey: qk.warnings, queryFn: api.warnings });
export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: api.projects });

export const useEmails = (f: EmailFilter) =>
  useQuery({ queryKey: qk.emails(f), queryFn: () => api.emails(f), placeholderData: (p) => p });
export const useEmail = (id: string | undefined) =>
  useQuery({ queryKey: qk.email(id ?? ''), queryFn: () => api.email(id ?? ''), ...opt(id) });

export const useInbound = (address?: string) =>
  useQuery({
    queryKey: qk.inbound(address),
    queryFn: () => api.inbound(address ? { address } : {}),
  });
export const useInboundMessage = (id: string | undefined) =>
  useQuery({
    queryKey: qk.inboundMessage(id ?? ''),
    queryFn: () => api.inboundMessage(id ?? ''),
    ...opt(id),
  });

export const useZones = () => useQuery({ queryKey: qk.zones, queryFn: api.zones });
export const useDomains = () => useQuery({ queryKey: qk.domains, queryFn: api.domains });
export const useDomain = (name: string) =>
  useQuery({ queryKey: qk.domain(name), queryFn: () => api.domain(name) });

export const useSuppressions = (f: SuppressionFilter) =>
  useQuery({
    queryKey: qk.suppressions(f),
    queryFn: () => api.suppressions(f),
    placeholderData: (p) => p,
  });

export const useLogs = (f: LogFilter) =>
  useQuery({ queryKey: qk.logs(f), queryFn: () => api.logs(f), placeholderData: (p) => p });
export const useLog = (id: string | undefined) =>
  useQuery({ queryKey: qk.log(id ?? ''), queryFn: () => api.log(id ?? ''), ...opt(id) });

export const useKeys = () => useQuery({ queryKey: qk.keys, queryFn: api.keys });
export const useWebhooks = () => useQuery({ queryKey: qk.webhooks, queryFn: api.webhooks });
export const useWebhook = (id: string | undefined) =>
  useQuery({ queryKey: qk.webhook(id ?? ''), queryFn: () => api.webhook(id ?? ''), ...opt(id) });
export const useAgents = () => useQuery({ queryKey: qk.agents, queryFn: api.agents });
export const useToolCalls = () => useQuery({ queryKey: qk.toolCalls, queryFn: api.toolCalls });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: api.settings });
export const useAccess = () => useQuery({ queryKey: qk.access, queryFn: api.access });
export const useSetupChecks = () =>
  useQuery({ queryKey: qk.setupChecks, queryFn: api.setupChecks });
export const useConsent = () => useQuery({ queryKey: qk.consent, queryFn: api.consent });

/** A mutation that refreshes the given query prefixes (and the sidebar counts) when it succeeds. */
function useWrite<A, R>(fn: (a: A) => Promise<R>, invalidate: readonly string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([...invalidate, 'counts'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

export const useCreateProject = () => useWrite(api.createProject, ['projects']);
export const useUpdateProject = () =>
  useWrite(
    (a: { id: string } & ProjectPatch) => {
      const { id, ...patch } = a;
      return api.updateProject(id, patch);
    },
    ['projects', 'domain', 'domains'],
  );
export const useDeleteProject = () => useWrite(api.deleteProject, ['projects']);
export const useAddDomain = () => useWrite(api.addDomain, ['domains', 'projects']);
export const useMoveDomain = () =>
  useWrite(
    (a: { name: string; projectId: string }) => api.moveDomain(a.name, a.projectId),
    ['domain', 'domains', 'projects'],
  );
export const useSetInbound = () =>
  useWrite(
    (a: { name: string; enabled: boolean }) => api.setInbound(a.name, a.enabled),
    ['domain', 'domains'],
  );
export const useSetTracking = () =>
  useWrite(
    (a: { name: string; openTracking?: boolean; clickTracking?: boolean }) => {
      const { name, ...flags } = a;
      return api.setTracking(name, flags);
    },
    ['domain'],
  );
export const useAddInboundAddress = () =>
  useWrite(
    (a: { name: string; address: string }) => api.addInboundAddress(a.name, a.address),
    ['domain'],
  );
export const useRemoveInboundAddress = () =>
  useWrite(
    (a: { name: string; address: string }) => api.removeInboundAddress(a.name, a.address),
    ['domain'],
  );
// Refreshes Inbound a little later too: the test lands there within a minute.
export const useSendInboundTest = () => useWrite(api.sendInboundTest, ['emails', 'inbound']);
export const useVerifyDomain = () => useWrite(api.verifyDomain, ['domain', 'domains']);
export const useDeleteDomain = () => useWrite(api.deleteDomain, ['domains', 'projects', 'keys']);
export const useAddSuppression = () => useWrite(api.addSuppression, ['suppressions']);
export const useRemoveSuppression = () => useWrite(api.removeSuppression, ['suppressions']);
export const useCreateKey = () =>
  useWrite(
    (a: { name: string; permission: KeyPermission; domain: string | null }) => api.createKey(a),
    ['keys', 'projects'],
  );
export const useCancelEmail = () => useWrite(api.cancelEmail, ['email', 'emails']);
export const useRevokeKey = () => useWrite(api.revokeKey, ['keys', 'projects']);
export const useCreateWebhook = () => useWrite(api.createWebhook, ['webhooks']);
export const useUpdateWebhook = () =>
  useWrite(
    (a: { id: string } & Partial<WebhookInput> & { enabled?: boolean }) => {
      const { id, ...patch } = a;
      return api.updateWebhook(id, patch);
    },
    ['webhooks', 'webhook'],
  );
export const useDeleteWebhook = () => useWrite(api.deleteWebhook, ['webhooks']);
export const useReplayDelivery = () => useWrite(api.replayDelivery, ['webhooks', 'webhook']);
export const useTemplates = () => useQuery({ queryKey: qk.templates, queryFn: api.templates });
export const useTemplate = (id: string | undefined) =>
  useQuery({ queryKey: qk.template(id ?? ''), queryFn: () => api.template(id ?? ''), ...opt(id) });
export const useCreateTemplate = () => useWrite(api.createTemplate, ['templates']);
export const useUpdateTemplate = () =>
  useWrite(
    ({ id, ...patch }: { id: string } & Partial<TemplateInput>) => api.updateTemplate(id, patch),
    ['templates', 'template'],
  );
export const usePublishTemplate = () => useWrite(api.publishTemplate, ['templates', 'template']);
export const useDuplicateTemplate = () => useWrite(api.duplicateTemplate, ['templates']);
export const useDeleteTemplate = () => useWrite(api.deleteTemplate, ['templates']);
export const useRevokeAgent = () => useWrite(api.revokeAgent, ['agents']);
export const useUpdateSettings = () =>
  useWrite((p: SettingsPatch) => api.updateSettings(p), ['settings']);
export const useCreateAccessApp = () => useWrite(api.createAccessApp, ['access']);
