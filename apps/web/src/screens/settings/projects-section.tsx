import { type FormEvent, useState } from 'react';
import { type Column, DataTable } from '~/components/data-table';
import { alertDialog, confirmDialog, promptDialog } from '~/components/dialog';
import { Empty, FormError } from '~/components/states';
import { Badge, Button, Card, Fav } from '~/components/ui/primitives';
import { fmtNum } from '~/lib/format';
import { useCreateProject, useDeleteProject, useProjects, useUpdateProject } from '~/lib/queries';
import type { Project } from '~/lib/types';

/** Blank means no project limit (only the account quota applies). */
const parseLimit = (raw: string): number | null | undefined => {
  const v = raw.trim();
  if (v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Create, rename, limit, pause and delete projects. The same rules as the projects_* MCP tools. */
export function ProjectsSection() {
  const projects = useProjects();
  const create = useCreateProject();
  const update = useUpdateProject();
  const remove = useDeleteProject();
  const [name, setName] = useState('');
  const [limit, setLimit] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const dailyLimit = parseLimit(limit);
    if (dailyLimit === undefined) return;
    try {
      await create.mutateAsync({ name: name.trim(), dailyLimit });
      setName('');
      setLimit('');
    } catch {
      // Rendered from the mutation state below.
    }
  };

  const rename = async (p: Project) => {
    const next = (await promptDialog(`Rename ${p.name}`, p.name, 'Rename'))?.trim();
    if (next && next !== p.name) update.mutate({ id: p.id, name: next });
  };

  const setDailyLimit = async (p: Project) => {
    const raw = await promptDialog(
      `Daily send limit for ${p.name}. Leave blank for no project limit.`,
      p.dailyLimit === null ? '' : String(p.dailyLimit),
    );
    if (raw === null) return;
    const dailyLimit = parseLimit(raw);
    if (dailyLimit === undefined)
      return alertDialog('Enter a whole number above 0, or leave it blank.');
    update.mutate({ id: p.id, dailyLimit });
  };

  const togglePaused = async (p: Project) => {
    if (
      !p.paused &&
      !(await confirmDialog(
        `Pause ${p.name}? Every send from it gets 403 project_paused until you resume.`,
        'Pause',
        true,
      ))
    )
      return;
    update.mutate({ id: p.id, paused: !p.paused });
  };

  const del = async (p: Project) => {
    if (p.domains.length > 0)
      return alertDialog(`Move or delete ${p.domains.join(', ')} before deleting ${p.name}.`);
    if (await confirmDialog(`Delete project ${p.name}? This cannot be undone.`, 'Delete', true))
      remove.mutate(p.id);
  };

  const columns: Column<Project>[] = [
    {
      head: 'Project',
      cell: (p) => (
        <div className="flex items-center gap-2">
          {p.domains[0] && <Fav domain={p.domains[0]} />}
          <b>{p.name}</b>
        </div>
      ),
    },
    {
      head: 'Domains',
      hide: 'sm',
      muted: true,
      cell: (p) => (p.domains.length ? p.domains.join(', ') : 'None'),
    },
    {
      head: 'Daily limit',
      num: true,
      cell: (p) => (p.dailyLimit === null ? 'Account quota' : fmtNum(p.dailyLimit)),
    },
    { head: 'Sent 30d', num: true, hide: 'sm', cell: (p) => fmtNum(p.sent30d) },
    {
      head: 'Status',
      cell: (p) => <Badge tone={p.paused ? 'warn' : 'ok'}>{p.paused ? 'Paused' : 'Sending'}</Badge>,
    },
    {
      head: '',
      cell: (p) => (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={() => rename(p)}>
            Rename
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDailyLimit(p)}>
            Limit
          </Button>
          <Button variant="ghost" size="sm" onClick={() => togglePaused(p)}>
            {p.paused ? 'Resume' : 'Pause'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => del(p)}>
            Delete
          </Button>
        </div>
      ),
    },
  ];

  const writeError = update.error ?? remove.error;

  return (
    <div className="flex flex-col gap-2.5">
      <DataTable
        columns={columns}
        rows={projects.data}
        rowKey={(p) => p.id}
        isLoading={projects.isFetching}
        error={projects.error}
        retry={projects.refetch}
        empty={<Empty title="No projects yet">Create one below, or ask your agent.</Empty>}
      />
      <FormError error={writeError} />
      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="fld min-w-[180px] flex-1">
            New project
            <input
              className="inp"
              required
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="shipfast"
            />
          </label>
          <label className="fld w-[160px]">
            Daily limit (optional)
            <input
              className="inp"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              placeholder="Account quota"
            />
          </label>
          <Button variant="primary" size="sm" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create project'}
          </Button>
        </form>
        {create.error && (
          <div className="pt-3">
            <FormError error={create.error} />
          </div>
        )}
      </Card>
    </div>
  );
}
