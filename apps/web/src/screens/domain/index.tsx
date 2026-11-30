import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { CircleAlert, CircleCheck, Clock, type LucideIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { StatusBadge } from '~/components/badges';
import { CopyButton, CopyForAgent } from '~/components/copy';
import { type Column, DataTable } from '~/components/data-table';
import { Callout, Timeline } from '~/components/details';
import { confirmDialog } from '~/components/dialog';
import { Page, PageHead } from '~/components/page';
import { Empty, FormError, Gate, PageSkeleton } from '~/components/states';
import { Button, Card, Fav, Switch, Tabs } from '~/components/ui/primitives';
import { capitalize, fmtAgo, fmtNum, fmtPct } from '~/lib/format';
import {
  useDeleteDomain,
  useDomain,
  useMoveDomain,
  useProjects,
  useSetTracking,
  useUpdateProject,
  useVerifyDomain,
} from '~/lib/queries';
import type { DnsRecord, DomainDetail, DomainStatus } from '~/lib/types';
import { cn } from '~/lib/utils';
import { confirmDeleteDomain } from '~/screens/domains/confirm-delete';
import { DailyChart } from './daily-chart';
import { ReceivingCard } from './receiving-card';

const route = getRouteApi('/_shell/domains/$name');

export function DomainScreen() {
  const { name } = route.useParams();
  const domain = useDomain(name);

  return (
    <>
      <PageHead
        crumb={{ label: 'Domains', to: '/domains' }}
        title={name}
        lead={<Fav domain={name} size={22} />}
        actions={
          <CopyForAgent prompt={`Run deliverability_check for ${name} and fix what fails.`} />
        }
      />
      <Page className="pt-4">
        <Gate q={domain} skeleton={<PageSkeleton />}>
          {(data) => <DomainBody name={name} detail={data} />}
        </Gate>
      </Page>
    </>
  );
}

/** One line on what the status means for sending. */
const STATUS_NOTE: Record<
  DomainStatus,
  { icon: LucideIcon; title: string; body: (d: DomainDetail) => ReactNode }
> = {
  verified: {
    icon: CircleCheck,
    title: 'Ready to send.',
    body: (d) => `${d.writtenBy} wrote the DNS records in ${d.zone}.`,
  },
  pending: {
    icon: Clock,
    title: 'Waiting for DNS.',
    body: () => 'Sending starts once the records resolve.',
  },
  failed: {
    icon: CircleAlert,
    title: 'DNS check failed.',
    body: () => 'Open DNS records to see which record is wrong.',
  },
};

const DNS_COLUMNS: Column<DnsRecord>[] = [
  { head: 'Label', cell: (r) => <b>{r.label}</b> },
  { head: 'Type', className: 'mono', cell: (r) => r.type },
  { head: 'Name', className: 'mono', cell: (r) => r.name },
  {
    head: 'Content',
    cell: (r) => (
      <div className="flex max-w-[320px] min-w-0 items-center gap-2">
        <span className="mono min-w-0 truncate" title={r.content}>
          {r.content}
        </span>
        <CopyButton text={r.content} variant="ghost" />
      </div>
    ),
  },
  { head: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
];

/** Summary and status first; configuration and the raw DNS records in tabs. */
function DomainBody({ name, detail }: { name: string; detail: DomainDetail }) {
  const navigate = useNavigate();
  const projects = useProjects();
  const setPaused = useUpdateProject();
  const move = useMoveDomain();
  const verify = useVerifyDomain();
  const remove = useDeleteDomain();
  const tracking = useSetTracking();

  const moveTo = async (projectId: string) => {
    const target = projects.data?.find((p) => p.id === projectId);
    if (
      target &&
      (await confirmDialog(
        `Move ${name} to ${target.name}? Its sends count toward that project.`,
        'Move',
      ))
    )
      move.mutate({ name, projectId });
  };

  const del = async () => {
    if (!(await confirmDeleteDomain(name))) return;
    remove.mutate(name, { onSuccess: () => navigate({ to: '/domains' }) });
  };

  const togglePaused = async () => {
    if (
      !detail.projectPaused &&
      !(await confirmDialog(
        `Pause ${detail.project}? Every send from it gets 403 project_paused until you resume.`,
        'Pause',
        true,
      ))
    )
      return;
    setPaused.mutate({ id: detail.projectId, paused: !detail.projectPaused });
  };

  const [tab, setTab] = useState<'config' | 'dns'>('config');
  const status = STATUS_NOTE[detail.status];
  const stats: [label: string, value: ReactNode][] = [
    ['Created', fmtAgo(detail.createdAt)],
    ['Status', <StatusBadge key="s" status={detail.status} />],
    ['Project', detail.project],
    ['Sent 30d', fmtNum(detail.sent30d)],
    ['Bounce rate', fmtPct(detail.bounceRate)],
  ];

  return (
    <div className="flex flex-col gap-5">
      <dl className="dom-stats">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      <div className={cn('dom-status', detail.status)}>
        <status.icon />
        <div>
          <b>{status.title}</b> {status.body(detail)}
        </div>
      </div>

      <Card className="w">
        <header>
          <h2>Last 30 days</h2>
        </header>
        <DailyChart days={detail.daily} />
      </Card>

      <div className="self-start">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'config', label: 'Configuration' },
            { value: 'dns', label: `DNS records · ${detail.records.length}` },
          ]}
        />
      </div>

      {tab === 'dns' ? (
        <Card className="w">
          <header>
            <h2>DNS records</h2>
            <span className="muted">
              Zone <span className="mono">{detail.zone}</span> · written by {detail.writtenBy}
            </span>
          </header>
          <DataTable
            flat
            columns={DNS_COLUMNS}
            rows={detail.records}
            rowKey={(r) => `${r.type}-${r.name}-${r.content}`}
            empty={<Empty title="No records written yet" />}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <ReceivingCard name={name} detail={detail} />

          <Card className="w">
            <header>
              <h2>Sending</h2>
            </header>
            <div className="set-rows">
              <div className="row">
                <div className="grow">
                  <b>Open tracking</b>
                  <div className="sub">
                    A hidden pixel records email.opened when the mail is shown
                  </div>
                </div>
                <Switch
                  aria-label="Open tracking"
                  checked={detail.openTracking}
                  disabled={tracking.isPending}
                  onChange={(e) => tracking.mutate({ name, openTracking: e.target.checked })}
                />
              </div>
              <div className="row">
                <div className="grow">
                  <b>Click tracking</b>
                  <div className="sub">Links go through this worker and record email.clicked</div>
                </div>
                <Switch
                  aria-label="Click tracking"
                  checked={detail.clickTracking}
                  disabled={tracking.isPending}
                  onChange={(e) => tracking.mutate({ name, clickTracking: e.target.checked })}
                />
              </div>
              <div className="row">
                <div className="grow">
                  <b>TLS</b>
                </div>
                <span className="muted">{capitalize(detail.tls)}</span>
              </div>
              <div className="row">
                <div className="grow">
                  <b>Pause project {detail.project}</b>
                  <div className="sub">
                    Every send returns <span className="mono">403 project_paused</span>
                  </div>
                </div>
                <Button size="sm" disabled={setPaused.isPending} onClick={togglePaused}>
                  {detail.projectPaused ? 'Resume' : 'Pause project'}
                </Button>
              </div>
            </div>
            {detail.projectPaused && (
              <div className="pt-3">
                <Callout tone="bad">
                  Project paused. Sends return <span className="mono">403 project_paused</span>.
                </Callout>
              </div>
            )}
          </Card>
          <Card className="w">
            <header>
              <h2>Domain</h2>
            </header>
            <div className="set-rows">
              <div className="row">
                <div className="grow">
                  <b>Project</b>
                  <div className="sub">Its sends, limits and pause follow the project</div>
                </div>
                <select
                  className="inp w-auto"
                  value={detail.projectId}
                  disabled={move.isPending || !projects.data}
                  onChange={(e) => moveTo(e.target.value)}
                >
                  {(projects.data ?? [{ id: detail.projectId, name: detail.project }]).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row">
                <div className="grow">
                  <b>Status check</b>
                  <div className="sub">Ask Cloudflare whether sending is enabled now</div>
                </div>
                <Button size="sm" disabled={verify.isPending} onClick={() => verify.mutate(name)}>
                  {verify.isPending ? 'Checking…' : 'Re-check'}
                </Button>
              </div>
              <div className="row">
                <div className="grow">
                  <b>Delete domain</b>
                  <div className="sub">Removes its sending records in Cloudflare and its keys</div>
                </div>
                <Button size="sm" disabled={remove.isPending} onClick={del}>
                  Delete
                </Button>
              </div>
            </div>
            <FormError
              error={
                move.error ?? verify.error ?? remove.error ?? setPaused.error ?? tracking.error
              }
            />
          </Card>

          {detail.events.length > 1 && (
            <Card className="w">
              <header>
                <h2>Events</h2>
              </header>
              <Timeline events={detail.events} />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
