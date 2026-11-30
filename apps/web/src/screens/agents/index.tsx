import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { C } from '~/components/code';
import { type Column, DataTable } from '~/components/data-table';
import { confirmDialog } from '~/components/dialog';
import { Page, PageHead } from '~/components/page';
import { Empty } from '~/components/states';
import { Av, actorName, Badge, Button } from '~/components/ui/primitives';
import { capitalize, fmtAgo, fmtDate, fmtNum, fmtTime } from '~/lib/format';
import { useAgents, useRevokeAgent, useSettings, useToolCalls } from '~/lib/queries';
import type { Agent, ToolCall } from '~/lib/types';

export function AgentsScreen() {
  const agents = useAgents();
  const calls = useToolCalls();
  const settings = useSettings();
  const revoke = useRevokeAgent();

  const columns: Column<Agent>[] = [
    {
      head: 'Agent',
      cell: (a) => (
        <div className="flex items-center gap-2.5">
          <Av who={a.client} size={28} />
          <div className="min-w-0">
            <b className="block truncate">{a.name}</b>
            {actorName(a.client) !== a.name && (
              <span className="muted block text-xs">{actorName(a.client)}</span>
            )}
          </div>
        </div>
      ),
    },
    { head: 'Scope', cell: (a) => <Badge>{capitalize(a.scope)}</Badge> },
    { head: 'Granted', muted: true, hide: 'sm', cell: (a) => fmtDate(a.grantedAt) },
    { head: 'Calls', num: true, hide: 'sm', cell: (a) => fmtNum(a.calls) },
    {
      head: 'Last call',
      num: true,
      muted: true,
      cell: (a) => (a.lastCallAt ? fmtAgo(a.lastCallAt) : 'Never'),
    },
    {
      head: '',
      className: 'text-right',
      cell: (a) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={async (e) => {
            e.stopPropagation();
            if (
              await confirmDialog(
                `Disconnect ${a.name}? It must ask for approval again.`,
                'Revoke',
                true,
              )
            )
              revoke.mutate(a.id);
          }}
        >
          Revoke
        </Button>
      ),
    },
  ];

  const callColumns: Column<ToolCall>[] = [
    {
      head: 'Client',
      cell: (c) => (
        <div className="flex items-center gap-2">
          <Av who={c.client} />
          <span className="hide-sm">{actorName(c.client)}</span>
        </div>
      ),
    },
    { head: 'Tool', cell: (c) => <span className="mono">{c.tool}</span> },
    {
      head: 'Args',
      muted: true,
      className: 'trunc',
      hide: 'sm',
      cell: (c) => <span className="mono">{c.args}</span>,
    },
    { head: 'Result', cell: (c) => <Badge tone={c.ok ? 'ok' : 'warn'}>{c.result}</Badge> },
    { head: 'Time', num: true, muted: true, cell: (c) => fmtTime(c.at) },
  ];

  function agentEmpty() {
    return (
      <Empty
        title="No agents connected"
        action={
          <Link to="/start" className="btn sm">
            Connect an agent
          </Link>
        }
        {...(settings.data
          ? { prompt: `Connect to sendmcp at ${settings.data.workerUrl}/mcp` }
          : {})}
      />
    );
  }

  return (
    <>
      <PageHead
        title="Agents"
        sub={agents.data && `${agents.data.length} connected`}
        actions={
          <Link to="/start" className="btn primary sm">
            <Plus />
            Connect agent
          </Link>
        }
        api={<C>{'// Agents connect with OAuth at /mcp'}</C>}
      />
      <Page className="pt-3.5">
        <DataTable
          columns={columns}
          rows={agents.data}
          rowKey={(a) => a.id}
          isLoading={agents.isFetching}
          error={agents.error}
          retry={agents.refetch}
          empty={agentEmpty()}
        />
        <h2 className="mt-6 mb-2">Recent tool calls</h2>
        <DataTable
          columns={callColumns}
          rows={calls.data}
          rowKey={(c) => c.id}
          isLoading={calls.isFetching}
          error={calls.error}
          retry={calls.refetch}
          empty={
            <Empty title="No tool calls yet">
              Calls your agents make through MCP show up here.
            </Empty>
          }
        />
      </Page>
    </>
  );
}
