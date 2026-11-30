import { getRouteApi } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { ProjectTag, StatusBadge } from '~/components/badges';
import { C, K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { Page, PageHead } from '~/components/page';
import { Empty, FormError } from '~/components/states';
import { Button, Fav, RowMenu } from '~/components/ui/primitives';
import { count, fmtNum, fmtPct } from '~/lib/format';
import { useDeleteDomain, useDomains, useVerifyDomain } from '~/lib/queries';
import type { Domain } from '~/lib/types';
import { AddDomainPanel } from './add-domain-panel';
import { confirmDeleteDomain } from './confirm-delete';

const route = getRouteApi('/_shell/domains');
type Search = ReturnType<typeof route.useSearch>;

const COLUMNS: Column<Domain>[] = [
  {
    head: 'Domain',
    cell: (d) => (
      <span className="flex items-center gap-2">
        <Fav domain={d.name} size={20} />
        <b>{d.name}</b>
      </span>
    ),
  },
  { head: 'Project', cell: (d) => <ProjectTag domain={d.name} />, hide: 'sm' },
  { head: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
  {
    head: 'Inbound',
    hide: 'sm',
    cell: (d) =>
      d.inbound ? <span className="mono">{d.inbound}</span> : <span className="muted">Off</span>,
  },
  { head: 'Sent 30d', num: true, cell: (d) => fmtNum(d.sent30d) },
  {
    head: 'Bounce',
    num: true,
    hide: 'sm',
    cell: (d) => (
      <span className={d.bounceRate != null && d.bounceRate > 0.04 ? 'up' : undefined}>
        {fmtPct(d.bounceRate)}
      </span>
    ),
  },
];

export function DomainsScreen() {
  const q = useDomains();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const verify = useVerifyDomain();
  const remove = useDeleteDomain();
  const open = (name: string) => navigate({ to: '/domains/$name', params: { name } });
  const columns: Column<Domain>[] = [
    ...COLUMNS,
    {
      head: '',
      className: 'w-0',
      cell: (d) => (
        <RowMenu
          label={`Actions for ${d.name}`}
          items={[
            { label: 'Open', onSelect: () => open(d.name) },
            { label: 'Re-check now', onSelect: () => verify.mutate(d.name) },
            {
              label: 'Delete…',
              danger: true,
              onSelect: async () => {
                if (await confirmDeleteDomain(d.name)) remove.mutate(d.name);
              },
            },
          ]}
        />
      ),
    },
  ];
  const set = (patch: Partial<Search>) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...patch }) });
  const domains = q.data;
  const verified = domains?.filter((d) => d.status === 'verified').length ?? 0;

  return (
    <>
      <PageHead
        title="Domains"
        sub={domains ? `${count(domains.length, 'domain')} · ${verified} verified` : undefined}
        actions={
          <Button variant="primary" size="sm" onClick={() => set({ add: true })}>
            <Plus />
            Add domain
          </Button>
        }
        api={
          <>
            <K>domains_add</K>({'{ name: '}
            <S>"notes.cafe"</S>
            {' })'} <C>{'// writes DNS into your zone'}</C>
            {'\n'}
            <K>domains_verify</K>({'{ name: '}
            <S>"notes.cafe"</S>
            {' })'}
            {'\n'}
            <K>deliverability_check</K>({'{ domain: '}
            <S>"shipfast.app"</S>
            {' })'}
          </>
        }
      />
      <Page className="pt-3.5">
        <FormError error={verify.error ?? remove.error} />
        <DataTable
          columns={columns}
          rows={domains}
          rowKey={(d) => d.name}
          onRow={(d) => open(d.name)}
          isLoading={q.isFetching}
          error={q.error}
          retry={q.refetch}
          empty={
            <Empty
              title="No domains yet"
              prompt="Set up email for shipfast.app and send me a test."
            >
              Your agent adds one and writes DNS into your Cloudflare zone.
            </Empty>
          }
        />
      </Page>
      <AddDomainPanel open={!!search.add} onClose={() => set({ add: undefined })} />
    </>
  );
}
