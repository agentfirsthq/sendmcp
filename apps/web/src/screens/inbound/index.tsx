import { getRouteApi } from '@tanstack/react-router';
import { AtSign, Inbox } from 'lucide-react';
import { ProjectTag } from '~/components/badges';
import { C, K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { FilterChip } from '~/components/filter-chip';
import { Bar, Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Card } from '~/components/ui/primitives';
import { fmtAgo } from '~/lib/format';
import { useCounts, useDomains, useInbound } from '~/lib/queries';
import type { Inbound } from '~/lib/types';
import { InboundPanel } from './inbound-panel';

const route = getRouteApi('/_shell/inbound');
type Search = ReturnType<typeof route.useSearch>;

export function InboundScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: Partial<Search>) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...patch }) });

  const counts = useCounts();
  const domains = useDomains();
  const q = useInbound(search.address);

  const addresses = (domains.data ?? []).flatMap((d) => (d.inbound ? [d.inbound] : []));

  const columns: Column<Inbound>[] = [
    {
      head: 'From',
      cell: (r) => (r.unread ? <b>{r.from}</b> : r.from),
    },
    { head: 'To', muted: true, cell: (r) => <span className="mono">{r.to}</span>, hide: 'sm' },
    { head: 'Subject', className: 'trunc', cell: (r) => r.subject },
    { head: 'Project', cell: (r) => <ProjectTag domain={r.domain} />, hide: 'sm' },
    { head: 'Received', num: true, cell: (r) => fmtAgo(r.receivedAt) },
  ];

  const empty = search.address ? (
    <Empty title="No mail for this address" onClear={() => set({ address: undefined })} />
  ) : (
    <Empty
      title="Nothing received yet"
      prompt="Receive mail on in.shipfast.app and post it to https://shipfast.app/api/inbound."
    >
      Turn on inbound for a subdomain. Your apex MX stays as it is.
    </Empty>
  );

  return (
    <>
      <PageHead
        title="Inbound"
        sub={counts.data ? `${counts.data.inboundUnread} new` : undefined}
        api={
          <>
            <C>{'// Read what came in'}</C>
            {'\n'}
            <K>inbound_list</K>({'{ address: '}
            <S>"support@in.shipfast.app"</S>
            {', unread: '}
            <K>true</K>
            {' })'}
            {'\n'}
            <K>inbound_get</K>(<S>"in_3k9a"</S>){'\n'}
            <C>{'// or set a webhook: POST https://shipfast.app/api/inbound on email.received'}</C>
          </>
        }
      />
      {addresses.length > 0 && (
        <Card className="banner">
          <Inbox />
          <div>
            <b>Receiving on subdomains only</b>{' '}
            <span className="muted">· {addresses.join(', ')}. Your apex MX is untouched.</span>
          </div>
        </Card>
      )}
      <Bar>
        <FilterChip
          icon={AtSign}
          label="Address"
          value={search.address}
          options={addresses}
          onChange={(v) => set({ address: v })}
        />
      </Bar>
      <Page>
        <DataTable
          columns={columns}
          rows={q.data?.items}
          rowKey={(r) => r.id}
          onRow={(r) => set({ open: r.id })}
          selected={search.open}
          total={q.data?.total}
          isLoading={q.isFetching}
          error={q.error}
          retry={q.refetch}
          empty={empty}
        />
      </Page>
      <InboundPanel id={search.open} onClose={() => set({ open: undefined })} />
    </>
  );
}
