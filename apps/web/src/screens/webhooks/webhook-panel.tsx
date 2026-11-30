import { useState } from 'react';
import { HttpBadge } from '~/components/badges';
import { CopyButton } from '~/components/copy';
import { type Column, DataTable } from '~/components/data-table';
import { KV, PanelSection } from '~/components/details';
import { confirmDialog } from '~/components/dialog';
import { SidePanel } from '~/components/side-panel';
import { Empty, Gate } from '~/components/states';
import { Badge, Button, Code, Switch } from '~/components/ui/primitives';
import { fmtAgo, fmtDateTime } from '~/lib/format';
import { useDeleteWebhook, useReplayDelivery, useUpdateWebhook, useWebhook } from '~/lib/queries';
import type { WebhookDelivery } from '~/lib/types';

export const DELIVERY_TONE = { delivered: 'ok', pending: 'warn', failed: 'bad' } as const;

const pretty = (json: string) => {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
};

export function WebhookPanel({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const hook = useWebhook(id);
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const replay = useReplayDelivery();
  const [shown, setShown] = useState<string>();
  const w = hook.data;

  const columns: Column<WebhookDelivery>[] = [
    { head: 'Event', cell: (d) => <span className="mono">{d.event}</span> },
    {
      head: 'Status',
      cell: (d) =>
        d.responseStatus ? (
          <HttpBadge status={d.responseStatus} />
        ) : (
          <Badge tone={DELIVERY_TONE[d.status]}>{d.status}</Badge>
        ),
    },
    { head: 'Tries', num: true, cell: (d) => d.attempts },
    { head: 'When', num: true, muted: true, cell: (d) => fmtAgo(d.createdAt) },
    {
      head: '',
      cell: (d) => (
        <Button
          variant="ghost"
          size="sm"
          disabled={replay.isPending}
          onClick={(e) => {
            e.stopPropagation();
            replay.mutate(d.id);
          }}
        >
          Replay
        </Button>
      ),
    },
  ];

  return (
    <SidePanel
      open={Boolean(id)}
      title={w?.endpoint ?? 'Webhook'}
      badge={w && (w.enabled ? <Badge tone="ok">Enabled</Badge> : <Badge>Disabled</Badge>)}
      onClose={onClose}
      footer={
        w && (
          <>
            <Switch
              aria-label="Enabled"
              checked={w.enabled}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ id: w.id, enabled: e.target.checked })}
            />
            <span className="text-sm">{w.enabled ? 'Enabled' : 'Disabled'}</span>
            <span className="end" />
            <Button
              size="sm"
              onClick={async () => {
                if (
                  await confirmDialog(
                    'Delete this webhook? Its delivery log goes with it.',
                    'Delete',
                    true,
                  )
                )
                  remove.mutate(w.id, { onSuccess: onClose });
              }}
            >
              Delete
            </Button>
          </>
        )
      }
    >
      <Gate q={hook}>
        {(d) => {
          const open = d.deliveries.find((x) => x.id === shown);
          return (
            <>
              <KV
                rows={[
                  ['Domain', d.domain ?? 'All domains'],
                  [
                    'Events',
                    <span key="ev" className="mono">
                      {d.events.join(', ')}
                    </span>,
                  ],
                  ['Created', fmtDateTime(d.createdAt)],
                ]}
              />
              <PanelSection title="Signing secret">
                <div className="keyonce">
                  <Code>{d.secret}</Code>
                  <CopyButton text={d.secret} />
                </div>
                <p className="muted text-xs">
                  Verify the svix-signature header with Resend's or Svix's webhook helpers.
                </p>
              </PanelSection>
              <PanelSection title="Deliveries">
                <DataTable
                  flat
                  columns={columns}
                  rows={d.deliveries}
                  rowKey={(x) => x.id}
                  onRow={(x) => setShown(x.id === shown ? undefined : x.id)}
                  selected={shown}
                  empty={
                    <Empty title="No deliveries yet">Events show here as they are sent.</Empty>
                  }
                />
              </PanelSection>
              {open && (
                <>
                  <PanelSection title={`Payload · ${open.id}`}>
                    <pre className="code m-0">{pretty(open.payload)}</pre>
                  </PanelSection>
                  <PanelSection title="Response">
                    <pre className="code m-0">{open.responseBody || 'No body'}</pre>
                  </PanelSection>
                </>
              )}
            </>
          );
        }}
      </Gate>
    </SidePanel>
  );
}
