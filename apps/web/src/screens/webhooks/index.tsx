import { getRouteApi } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { HttpBadge } from '~/components/badges';
import { K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Badge, Button } from '~/components/ui/primitives';
import { count, fmtAgo } from '~/lib/format';
import { useWebhooks } from '~/lib/queries';
import type { Webhook } from '~/lib/types';
import { CreateWebhookPanel } from './create-webhook-panel';
import { DELIVERY_TONE, WebhookPanel } from './webhook-panel';

const route = getRouteApi('/_shell/webhooks');

export function WebhooksScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: { create?: true; open?: string }) =>
    navigate({ search: (s) => ({ ...s, create: undefined, open: undefined, ...patch }) });
  const hooks = useWebhooks();

  const columns: Column<Webhook>[] = [
    { head: 'Endpoint', cell: (w) => <span className="mono trunc">{w.endpoint}</span> },
    {
      head: 'Events',
      hide: 'sm',
      cell: (w) => (w.events.length > 2 ? count(w.events.length, 'event') : w.events.join(', ')),
    },
    {
      head: 'Domain',
      hide: 'sm',
      cell: (w) =>
        w.domain ? <span className="mono">{w.domain}</span> : <span className="muted">All</span>,
    },
    {
      head: 'Status',
      cell: (w) => (w.enabled ? <Badge tone="ok">Enabled</Badge> : <Badge>Disabled</Badge>),
    },
    {
      head: 'Last delivery',
      num: true,
      muted: true,
      cell: (w) =>
        w.lastDelivery ? (
          <span className="inline-flex items-center gap-2">
            {w.lastDelivery.responseStatus ? (
              <HttpBadge status={w.lastDelivery.responseStatus} />
            ) : (
              <Badge tone={DELIVERY_TONE[w.lastDelivery.status]}>{w.lastDelivery.status}</Badge>
            )}
            {fmtAgo(w.lastDelivery.at)}
          </span>
        ) : (
          'Never'
        ),
    },
  ];

  return (
    <>
      <PageHead
        title="Webhooks"
        sub={hooks.data && count(hooks.data.length, 'webhook')}
        actions={
          <Button variant="primary" size="sm" onClick={() => set({ create: true })}>
            <Plus />
            Add webhook
          </Button>
        }
        api={
          <>
            <K>webhook_create</K>({'{ '}endpoint: <S>"https://app.dev/hooks"</S>, events: [
            <S>"email.bounced"</S>]{' }'})
          </>
        }
      />
      <Page className="pt-3.5">
        <DataTable
          columns={columns}
          rows={hooks.data}
          rowKey={(w) => w.id}
          onRow={(w) => set({ open: w.id })}
          selected={search.open}
          isLoading={hooks.isFetching}
          error={hooks.error}
          retry={hooks.refetch}
          empty={
            <Empty title="No webhooks">
              Get email and domain events POSTed to your app, signed like Resend's.
            </Empty>
          }
        />
      </Page>
      <CreateWebhookPanel
        open={search.create === true}
        onClose={() => set({})}
        onCreated={(id) => set({ open: id })}
      />
      <WebhookPanel id={search.open} onClose={() => set({})} />
    </>
  );
}
