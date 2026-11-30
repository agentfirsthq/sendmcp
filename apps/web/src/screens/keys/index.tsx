import { getRouteApi } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { K, S } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { confirmDialog } from '~/components/dialog';
import { Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Badge, Button } from '~/components/ui/primitives';
import { capitalize, count, fmtAgo, fmtNum } from '~/lib/format';
import { useKeys, useRevokeKey } from '~/lib/queries';
import type { ApiKey } from '~/lib/types';
import { CreateKeyPanel } from './create-key-panel';

const route = getRouteApi('/_shell/keys');

const PERMISSION_TONE = { sending: 'info', full: 'warn', test: undefined } as const;

export function KeysScreen() {
  const search = route.useSearch();
  const navigate = route.useNavigate();

  const setCreate = (create: boolean | undefined) =>
    navigate({ search: (s) => ({ ...s, create }) });
  const keys = useKeys();
  const revoke = useRevokeKey();

  const columns: Column<ApiKey>[] = [
    { head: 'Name', cell: (k) => <b>{k.name}</b> },
    {
      head: 'Key',
      muted: true,
      cell: (k) => <span className="mono">{k.prefix}…</span>,
      hide: 'sm',
    },
    {
      head: 'Permission',
      cell: (k) => <Badge tone={PERMISSION_TONE[k.permission]}>{capitalize(k.permission)}</Badge>,
    },
    {
      head: 'Domain',
      hide: 'sm',
      cell: (k) =>
        k.domain ? <span className="mono">{k.domain}</span> : <span className="muted">All</span>,
    },
    { head: 'Uses', num: true, cell: (k) => fmtNum(k.uses), hide: 'sm' },
    {
      head: 'Last used',
      num: true,
      muted: true,
      cell: (k) => (k.lastUsedAt ? fmtAgo(k.lastUsedAt) : 'Never'),
    },
    {
      head: '',
      cell: (k) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={async (e) => {
            e.stopPropagation();
            if (
              await confirmDialog(
                `Revoke ${k.name}? Apps using it get 401 at once.`,
                'Revoke',
                true,
              )
            )
              revoke.mutate(k.id);
          }}
        >
          Revoke
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHead
        title="API keys"
        sub={keys.data && count(keys.data.length, 'key')}
        actions={
          <Button variant="primary" size="sm" onClick={() => setCreate(true)}>
            <Plus />
            Create key
          </Button>
        }
        api={
          <>
            <K>keys_create</K>({'{ '}name: <S>"ci"</S>, permission: <S>"sending"</S>, domain:{' '}
            <S>"shipfast.app"</S>
            {' }'})
          </>
        }
      />
      <Page className="pt-3.5">
        <DataTable
          columns={columns}
          rows={keys.data}
          rowKey={(k) => k.id}
          isLoading={keys.isFetching}
          error={keys.error}
          retry={keys.refetch}
          empty={
            <Empty title="No API keys">Agents use OAuth. Keys are for your app code and CI.</Empty>
          }
        />
      </Page>
      <CreateKeyPanel open={search.create === true} onClose={() => setCreate(undefined)} />
    </>
  );
}
