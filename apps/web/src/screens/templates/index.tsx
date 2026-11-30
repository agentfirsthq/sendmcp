import { getRouteApi } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { count, fmtAgo } from '~/lib/format';
import { useTemplates } from '~/lib/queries';
import type { Template } from '~/lib/types';
import { TemplatePanel, TemplateStatus } from './template-panel';

const route = getRouteApi('/_shell/templates');

export function TemplatesScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const set = (patch: { create?: true; open?: string }) =>
    navigate({ search: (s) => ({ ...s, create: undefined, open: undefined, ...patch }) });
  const templates = useTemplates();

  const columns: Column<Template>[] = [
    { head: 'Name', cell: (t) => t.name },
    {
      head: 'Alias',
      hide: 'sm',
      cell: (t) =>
        t.alias ? <span className="mono">{t.alias}</span> : <span className="muted">—</span>,
    },
    { head: 'Status', cell: (t) => <TemplateStatus t={t} /> },
    { head: 'Updated', num: true, muted: true, cell: (t) => fmtAgo(t.updatedAt) },
  ];

  return (
    <>
      <PageHead
        title="Templates"
        sub={templates.data && count(templates.data.length, 'template')}
        actions={
          <Button variant="primary" size="sm" onClick={() => set({ create: true })}>
            <Plus />
            New template
          </Button>
        }
        api={
          <>
            <K>emails_send</K>({'{ '}to: <S>"ann@app.dev"</S>, template: {'{ '}id: <S>"welcome"</S>,
            variables: {'{ '}NAME: <S>"Ann"</S>
            {' } } })'}
          </>
        }
      />
      <Page className="pt-3.5">
        <DataTable
          columns={columns}
          rows={templates.data}
          rowKey={(t) => t.id}
          onRow={(t) => set({ open: t.id })}
          selected={search.open}
          isLoading={templates.isFetching}
          error={templates.error}
          retry={templates.refetch}
          empty={
            <Empty title="No templates">
              Write an email once with {'{{{VARIABLES}}}'}, publish it, and send it by id or alias.
            </Empty>
          }
        />
      </Page>
      <TemplatePanel
        id={search.open}
        creating={search.create === true}
        onClose={() => set({})}
        onOpen={(id) => set({ open: id })}
      />
    </>
  );
}
