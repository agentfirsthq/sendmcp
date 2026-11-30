import { getRouteApi } from '@tanstack/react-router';
import { KeyRound, Plug } from 'lucide-react';
import { HttpBadge } from '~/components/badges';
import { K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { FilterChip } from '~/components/filter-chip';
import { Bar, Page, PageHead } from '~/components/page';
import { SearchField } from '~/components/search-field';
import { Empty } from '~/components/states';
import { Badge, Tabs } from '~/components/ui/primitives';
import { fmtNum, fmtTime } from '~/lib/format';
import { useKeys, useLogs, useSettings } from '~/lib/queries';
import type { LogEntry } from '~/lib/types';
import { LogPanel } from './log-panel';

const route = getRouteApi('/_shell/logs');
type Search = ReturnType<typeof route.useSearch>;

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'errors', label: 'Errors' },
  { value: '2xx', label: '2xx' },
] as const;

const COLUMNS: Column<LogEntry>[] = [
  { head: 'Method', cell: (r) => <b className="mono">{r.method}</b> },
  { head: 'Path', cell: (r) => <span className="mono">{r.path}</span>, className: 'trunc' },
  { head: 'Status', cell: (r) => <HttpBadge status={r.status} /> },
  {
    head: 'Source',
    hide: 'sm',
    cell: (r) =>
      r.viaMcp ? <Badge tone="info">MCP</Badge> : <span className="muted">{r.source}</span>,
  },
  { head: 'Key', cell: (r) => r.keyName ?? '—', muted: true, hide: 'sm' },
  { head: 'Duration', cell: (r) => `${r.durationMs} ms`, num: true, hide: 'sm' },
  { head: 'Time', cell: (r) => fmtTime(r.createdAt), num: true },
];

export function LogsScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: Partial<Search>) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...patch }) });

  const settings = useSettings();
  const keys = useKeys();

  const { open, ...filter } = search;
  const logs = useLogs(filter);
  const retention = settings.data?.logRetentionDays;
  const filtered = Boolean(search.status || search.source || search.key || search.q);

  const clear = () =>
    set({ status: undefined, source: undefined, key: undefined, q: undefined, open: undefined });

  return (
    <>
      <PageHead
        title="Logs"
        sub={
          logs.data &&
          `${fmtNum(logs.data.total)} requests${retention ? ` · ${retention} days kept` : ''}`
        }
        api={
          <>
            <K>logs_list</K>({'{ '}status: <S>"errors"</S>, since: <S>"1h"</S> {'}'})<br />
            <K>logs_get</K>(<S>"req_7Hq2"</S>)
          </>
        }
      />
      <Bar>
        <Tabs
          value={search.status ?? 'all'}
          items={TABS}
          onChange={(v) => set({ status: v === 'all' ? undefined : v, open: undefined })}
        />
        <FilterChip
          icon={Plug}
          label="Source"
          anyLabel="Any"
          value={search.source}
          options={[
            { value: 'mcp', label: 'MCP' },
            { value: 'sdk', label: 'SDK / REST' },
          ]}
          onChange={(v) => set({ source: v, open: undefined })}
        />
        <FilterChip
          icon={KeyRound}
          label="API key"
          anyLabel="Any"
          value={search.key}
          options={keys.data?.map((k) => k.name) ?? []}
          onChange={(v) => set({ key: v, open: undefined })}
        />
        <span className="flex-1" />
        <SearchField
          value={search.q}
          label="Search path or request ID"
          onCommit={(q) => set({ q, open: undefined })}
        />
      </Bar>
      <Page>
        <DataTable
          columns={COLUMNS}
          rows={logs.data?.items}
          rowKey={(r) => r.id}
          selected={open}
          total={logs.data?.total}
          isLoading={logs.isFetching}
          error={logs.error}
          retry={logs.refetch}
          onRow={(r) => set({ open: r.id })}
          empty={
            <Empty title="No requests yet" onClear={filtered && clear}>
              Every API and MCP call is logged here.
            </Empty>
          }
        />
      </Page>
      <LogPanel id={open} onClose={() => set({ open: undefined })} />
    </>
  );
}
