import { getRouteApi } from '@tanstack/react-router';
import { Globe, KeyRound } from 'lucide-react';
import { ProjectTag, StatusBadge } from '~/components/badges';
import { C, K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { FilterChip } from '~/components/filter-chip';
import { Bar, Page, PageHead } from '~/components/page';
import { SearchField } from '~/components/search-field';
import { Empty } from '~/components/states';
import { Tabs } from '~/components/ui/primitives';
import { fmtAgo, fmtDateTime, fmtNum } from '~/lib/format';
import { useCounts, useDomains, useEmails, useKeys } from '~/lib/queries';
import type { Email } from '~/lib/types';
import { EmailPanel } from './email-panel';

const route = getRouteApi('/_shell/emails');
type Search = ReturnType<typeof route.useSearch>;

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'bounced', label: 'Bounced' },
  { value: 'delayed', label: 'Delayed' },
  { value: 'scheduled', label: 'Scheduled' },
] as const;

type TabValue = (typeof TABS)[number]['value'];

const COLUMNS: Column<Email>[] = [
  { head: 'To', cell: (r) => r.to },
  { head: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
  { head: 'Subject', cell: (r) => r.subject, className: 'trunc' },
  { head: 'Domain', cell: (r) => <ProjectTag domain={r.domain} />, hide: 'sm' },
  { head: 'Key', cell: (r) => r.keyName, muted: true, hide: 'sm' },
  {
    head: 'Sent',
    num: true,
    muted: true,
    cell: (r) =>
      r.status === 'scheduled' && r.scheduledAt ? fmtDateTime(r.scheduledAt) : fmtAgo(r.createdAt),
  },
];

const API = (
  <>
    <C>{'// The same list, from your agent'}</C>
    {'\n'}
    <K>emails_list</K>
    {'({ status: '}
    <S>"bounced"</S>
    {', domain: '}
    <S>"shipfast.app"</S>
    {', since: '}
    <S>"30d"</S>
    {' })'}
    {'\n'}
    <K>events_list</K>
    {'({ email_id: '}
    <S>"em_8f2k"</S>
    {' })'}
    {'\n'}
    <K>bounce_explain</K>
    {'({ email_id: '}
    <S>"em_8f2k"</S>
    {' })'}
    <C>{'   // what the SMTP reply means and what to fix'}</C>
  </>
);

export function EmailsScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: Partial<Search>) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...patch }) });

  const counts = useCounts();
  const domains = useDomains();
  const keys = useKeys();

  const { open, ...filter } = search;
  const emails = useEmails(filter);

  const hasFilter = Boolean(search.status || search.domain || search.key || search.q);

  const clear = () =>
    set({ status: undefined, domain: undefined, key: undefined, q: undefined, open: undefined });

  return (
    <>
      <PageHead
        title="Emails"
        sub={counts.data ? `${fmtNum(counts.data.emails30d)} in 30 days` : undefined}
        api={API}
      />
      <Bar>
        <Tabs<TabValue>
          value={search.status ?? 'all'}
          items={TABS}
          onChange={(v) => set({ status: v === 'all' ? undefined : v, open: undefined })}
        />
        <FilterChip
          icon={Globe}
          label="Domain"
          value={search.domain}
          options={(domains.data ?? []).map((d) => d.name)}
          onChange={(v) => set({ domain: v, open: undefined })}
        />
        <FilterChip
          icon={KeyRound}
          label="API key"
          anyLabel="Any"
          value={search.key}
          options={(keys.data ?? []).map((k) => k.name)}
          onChange={(v) => set({ key: v, open: undefined })}
        />
        <SearchField
          value={search.q}
          label="Search recipient or ID"
          onCommit={(q) => set({ q, open: undefined })}
        />
      </Bar>
      <Page>
        <DataTable
          columns={COLUMNS}
          rows={emails.data?.items}
          rowKey={(r) => r.id}
          total={emails.data?.total}
          isLoading={emails.isFetching}
          error={emails.error}
          retry={emails.refetch}
          selected={open}
          onRow={(r) => set({ open: r.id })}
          empty={
            hasFilter ? (
              <Empty title="No emails match these filters" onClear={clear} />
            ) : (
              <Empty title="No emails yet" prompt="Send me a test email from shipfast.app.">
                Ask your agent “send me a test from shipfast.app”, or POST /emails with a key.
              </Empty>
            )
          }
        />
      </Page>
      <EmailPanel id={open} onClose={() => set({ open: undefined })} />
    </>
  );
}
