import { X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Callout } from '~/components/details';
import { confirmDialog } from '~/components/dialog';
import { MailBody } from '~/components/mail-body';
import { SidePanel } from '~/components/side-panel';
import { errorText, Gate } from '~/components/states';
import { Badge, Button } from '~/components/ui/primitives';
import {
  useCreateTemplate,
  useDeleteTemplate,
  useDuplicateTemplate,
  usePublishTemplate,
  useTemplate,
  useUpdateTemplate,
} from '~/lib/queries';
import type { Template, TemplateInput, TemplateVariable } from '~/lib/types';

export function TemplateStatus({ t }: { t: Template }) {
  if (t.status === 'draft') return <Badge>Draft</Badge>;
  return t.unpublished ? (
    <Badge tone="warn">Published · edited</Badge>
  ) : (
    <Badge tone="ok">Published</Badge>
  );
}

const BLANK: TemplateInput = {
  name: '',
  alias: null,
  from: null,
  subject: null,
  html: '',
  text: null,
  variables: [],
};

/** Opens an existing template by `id`, or a blank one while `creating`. */
export function TemplatePanel({
  id,
  creating,
  onClose,
  onOpen,
}: {
  id: string | undefined;
  creating: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const tpl = useTemplate(creating ? undefined : id);
  const create = useCreateTemplate();
  const update = useUpdateTemplate();
  const publish = usePublishTemplate();
  const duplicate = useDuplicateTemplate();
  const remove = useDeleteTemplate();
  const [error, setError] = useState<string | null>(null);
  const busy = [create, update, publish, duplicate, remove].some((m) => m.isPending);
  const t = creating ? undefined : tpl.data;

  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the error when another template opens
  useEffect(() => setError(null), [id, creating]);

  async function save(input: TemplateInput, andPublish: boolean) {
    setError(null);
    try {
      let saved = t
        ? await update.mutateAsync({ id: t.id, ...input })
        : await create.mutateAsync(input);
      if (andPublish) saved = await publish.mutateAsync(saved.id);
      if (saved.id !== id) onOpen(saved.id);
    } catch (err) {
      setError(errorText(err, 'Could not save the template'));
    }
  }

  return (
    <SidePanel
      open={creating || Boolean(id)}
      title={creating ? 'New template' : (t?.name ?? 'Template')}
      badge={t && <TemplateStatus t={t} />}
      onClose={onClose}
      footer={
        <>
          {t && (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (
                    await confirmDialog(
                      `Delete ${t.name}? Sends that use it start failing.`,
                      'Delete',
                      true,
                    )
                  )
                    remove.mutate(t.id, { onSuccess: onClose });
                }}
              >
                Delete
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => duplicate.mutate(t.id, { onSuccess: (d) => onOpen(d.id) })}
              >
                Duplicate
              </Button>
            </>
          )}
          <span className="end" />
          <Button size="sm" type="submit" form="template" value="save" disabled={busy}>
            Save draft
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form="template"
            value="publish"
            disabled={busy}
          >
            Publish
          </Button>
        </>
      }
    >
      {error && <Callout tone="bad">{error}</Callout>}
      {creating ? (
        <Editor key="new" initial={BLANK} onSave={save} />
      ) : (
        <Gate q={tpl}>{(d) => <Editor key={d.id} initial={d} onSave={save} />}</Gate>
      )}
    </SidePanel>
  );
}

type Form = Omit<TemplateInput, 'variables'> & {
  variables: (TemplateVariable & { uid: string })[];
};

function Editor({
  initial,
  onSave,
}: {
  initial: TemplateInput;
  onSave: (input: TemplateInput, andPublish: boolean) => void;
}) {
  // Each variable row gets a stable React key; `uid` never leaves the editor.
  const [f, setF] = useState<Form>(() => ({
    name: initial.name,
    alias: initial.alias,
    from: initial.from,
    subject: initial.subject,
    html: initial.html,
    text: initial.text,
    variables: initial.variables.map((v) => ({ ...v, uid: crypto.randomUUID() })),
  }));
  const set = (patch: Partial<Form>) => setF((cur) => ({ ...cur, ...patch }));
  const setVar = (i: number, patch: Partial<TemplateVariable>) =>
    set({ variables: f.variables.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const text = (v: string) => (v.trim() === '' ? null : v);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const variables = f.variables.map(({ uid, ...v }) => v);
    onSave({ ...f, name: f.name.trim(), variables }, submitter?.value === 'publish');
  }

  return (
    <form id="template" onSubmit={submit} className="flex flex-col gap-4">
      <label className="fld">
        Name
        <input
          className="inp"
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
          required
        />
      </label>
      <label className="fld">
        Alias
        <input
          className="inp mono"
          placeholder="welcome"
          pattern="[\w\-]{1,100}"
          value={f.alias ?? ''}
          onChange={(e) => set({ alias: text(e.target.value) })}
        />
      </label>
      <label className="fld">
        From
        <input
          className="inp"
          placeholder="Acme <hello@acme.dev> — or set it on each send"
          value={f.from ?? ''}
          onChange={(e) => set({ from: text(e.target.value) })}
        />
      </label>
      <label className="fld">
        Subject
        <input
          className="inp"
          placeholder="Welcome, {{{NAME}}}"
          value={f.subject ?? ''}
          onChange={(e) => set({ subject: text(e.target.value) })}
        />
      </label>
      <label className="fld">
        HTML
        <textarea
          className="inp mono"
          rows={8}
          value={f.html}
          onChange={(e) => set({ html: e.target.value })}
          required
        />
      </label>
      <label className="fld">
        Plain text
        <textarea
          className="inp mono"
          rows={3}
          placeholder="Optional"
          value={f.text ?? ''}
          onChange={(e) => set({ text: text(e.target.value) })}
        />
      </label>
      <div className="fld">
        Variables
        {f.variables.map((v, i) => (
          <div key={v.uid} className="flex items-center gap-2">
            <input
              className="inp mono min-w-0 flex-1"
              aria-label="Key"
              placeholder="NAME"
              pattern="[A-Za-z0-9_]{1,50}"
              value={v.key}
              onChange={(e) => setVar(i, { key: e.target.value })}
              required
            />
            <select
              className="inp"
              aria-label="Type"
              value={v.type}
              onChange={(e) =>
                setVar(i, { type: e.target.value as TemplateVariable['type'], fallbackValue: null })
              }
            >
              <option value="string">string</option>
              <option value="number">number</option>
            </select>
            <input
              className="inp min-w-0 flex-1"
              aria-label="Fallback"
              placeholder="Required"
              type={v.type === 'number' ? 'number' : 'text'}
              value={v.fallbackValue ?? ''}
              onChange={(e) =>
                setVar(i, {
                  fallbackValue:
                    e.target.value === ''
                      ? null
                      : v.type === 'number'
                        ? Number(e.target.value)
                        : e.target.value,
                })
              }
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label="Remove variable"
              onClick={() => set({ variables: f.variables.filter((_, j) => j !== i) })}
            >
              <X />
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          className="self-start"
          onClick={() =>
            set({
              variables: [
                ...f.variables,
                { key: '', type: 'string', fallbackValue: null, uid: crypto.randomUUID() },
              ],
            })
          }
        >
          Add variable
        </Button>
        <span className="text-xs">
          Write {'{{{KEY}}}'} in the subject or body. Without a fallback, every send must give it.
        </span>
      </div>
      {f.html && (
        <div className="fld">
          Preview
          <MailBody html={f.html} text={f.text ?? ''} />
        </div>
      )}
    </form>
  );
}
