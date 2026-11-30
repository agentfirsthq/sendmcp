import { type FormEvent, useEffect, useState } from 'react';
import { CopyButton } from '~/components/copy';
import { Callout, KV } from '~/components/details';
import { SidePanel } from '~/components/side-panel';
import { errorText } from '~/components/states';
import { Button, Code } from '~/components/ui/primitives';
import { capitalize } from '~/lib/format';
import { useCreateKey, useDomains } from '~/lib/queries';
import type { CreatedKey, KeyPermission } from '~/lib/types';

const PERMISSIONS: { value: KeyPermission; label: string; hint: string }[] = [
  {
    value: 'sending',
    label: 'Sending',
    hint: 'Only POST /emails, for one domain. Use this in apps.',
  },
  { value: 'full', label: 'Full access', hint: 'Domains, keys, suppressions. Keep out of apps.' },
  { value: 'test', label: 'Test', hint: 'Test mode. Nothing is delivered.' },
];

export function CreateKeyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [permission, setPermission] = useState<KeyPermission>('sending');
  const [domain, setDomain] = useState('');
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const domains = useDomains();
  const create = useCreateKey();

  useEffect(() => {
    if (open) return;
    setName('');
    setPermission('sending');
    setDomain('');
    setCreated(null);
    setError(null);
  }, [open]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    try {
      const key = await create.mutateAsync({
        name: name.trim(),
        permission,
        domain: domain === '' ? null : domain,
      });
      setCreated(key);
    } catch (err) {
      setError(errorText(err, 'Could not create the key'));
    }
  }

  const footer = created ? (
    <>
      <span className="end" />
      <Button variant="primary" size="sm" onClick={onClose}>
        Done
      </Button>
    </>
  ) : (
    <>
      <span className="end" />
      <Button size="sm" onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        type="submit"
        form="create-key"
        disabled={create.isPending || name.trim() === ''}
      >
        Create key
      </Button>
    </>
  );

  return (
    <SidePanel open={open} title="Create API key" onClose={onClose} footer={footer}>
      {created ? (
        <>
          <Callout>Copy it now. It is not shown again.</Callout>
          <div className="keyonce">
            <Code>{created.token}</Code>
            <CopyButton text={created.token} />
          </div>
          <KV
            rows={[
              ['Name', created.name],
              [
                'Permission',
                `${capitalize(created.permission)}${created.domain ? ` · ${created.domain}` : ' · All domains'}`,
              ],
            ]}
          />
        </>
      ) : (
        <form id="create-key" onSubmit={submit} className="flex flex-col gap-4">
          {error && <Callout tone="bad">{error}</Callout>}
          <label className="fld">
            Name
            <input
              className="inp"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <div className="fld">
            Permission
            <div className="card scope">
              {PERMISSIONS.map((p) => (
                <div key={p.value}>
                  <input
                    id={`perm-${p.value}`}
                    type="radio"
                    name="permission"
                    checked={permission === p.value}
                    onChange={() => setPermission(p.value)}
                  />
                  <label htmlFor={`perm-${p.value}`} className="grow">
                    <div>{p.label}</div>
                    <div className="sub">{p.hint}</div>
                  </label>
                </div>
              ))}
            </div>
          </div>
          <label className="fld">
            Domain
            <select className="inp" value={domain} onChange={(e) => setDomain(e.target.value)}>
              <option value="">All domains</option>
              {domains.data?.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </form>
      )}
    </SidePanel>
  );
}
