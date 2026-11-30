import { getRouteApi } from '@tanstack/react-router';
import { Globe, Plus } from 'lucide-react';
import { ProjectTag } from '~/components/badges';
import { K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { FilterChip } from '~/components/filter-chip';
import { Bar, Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Badge, Button, Tabs } from '~/components/ui/primitives';
import { capitalize, count, fmtAgo } from '~/lib/format';
import { useDomains, useSuppressions } from '~/lib/queries';
import type { Suppression } from '~/lib/types';
import { AddSuppressionPanel } from './add-suppression-panel';
import { SuppressionPanel } from './suppression-panel';

const route = getRouteApi('/_shell/suppressions');
type Search = ReturnType<typeof route.useSearch>;

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'complaint', label: 'Complaint' },
  { value: 'manual', label: 'Manual' },
] as const;

const COLUMNS: Column<Suppression>[] = [
  { head: 'Email', cell: (s) => <span className="mono">{s.email}</span> },
  { head: 'Origin', cell: (s) => <Badge tone="warn">{capitalize(s.origin)}</Badge> },
  {
    head: 'Reason',
    cell: (s) => <span className="trunc muted">{s.reason}</span>,
    className: 'trunc muted',
    hide: 'sm',
  },
  { head: 'Domain', cell: (s) => <ProjectTag domain={s.domain} />, hide: 'sm' },
  { head: 'Added', num: true, muted: true, cell: (s) => fmtAgo(s.addedAt) },
];

export function SuppressionsScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: Partial<Search>) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...patch }) });
  const domains = useDomains();

  const { open: openEmail, add, ...filter } = search;
  const suppressions = useSuppressions(filter);
  const items = suppressions.data?.items;
  const filtered = Boolean(search.origin || search.domain);
  const open = items?.find((s) => s.email === openEmail);

  const clear = () => navigate({ to: '.', search: {} });

  return (
    <>
      <PageHead
        title="Suppressions"
        sub={suppressions.data && count(suppressions.data.total, 'address', 'addresses')}
        actions={
          <Button variant="primary" size="sm" onClick={() => set({ add: true })}>
            <Plus />
            Add address
          </Button>
        }
        api={
          <>
            <K>suppressions_list</K>({'{ origin: '}
            <S>"bounce"</S>
            {' }'})<br />
            <K>suppressions_add</K>({'{ email: '}
            <S>"x@y.com"</S>, domain: <S>"shipfast.app"</S>
            {' }'})<br />
            <K>suppressions_remove</K>({'{ email: '}
            <S>"x@y.com"</S>
            {' }'})
          </>
        }
      />
      <Bar>
        <Tabs
          value={search.origin ?? 'all'}
          items={TABS}
          onChange={(v) => set({ origin: v === 'all' ? undefined : v, open: undefined })}
        />
        <FilterChip
          icon={Globe}
          label="Domain"
          value={search.domain}
          options={domains.data?.map((d) => d.name) ?? []}
          onChange={(v) => set({ domain: v, open: undefined })}
        />
      </Bar>
      <Page>
        <DataTable
          columns={COLUMNS}
          rows={items}
          rowKey={(s) => s.email}
          selected={search.open}
          total={suppressions.data?.total}
          isLoading={suppressions.isFetching}
          error={suppressions.error}
          retry={suppressions.refetch}
          onRow={(s) => set({ open: s.email })}
          empty={
            <Empty title="No suppressed addresses" onClear={filtered && clear}>
              Hard bounces and complaints land here and are never mailed again.
            </Empty>
          }
        />
      </Page>
      <SuppressionPanel item={open} onClose={() => set({ open: undefined })} />
      <AddSuppressionPanel open={!!add} onClose={() => set({ add: undefined })} />
    </>
  );
}
