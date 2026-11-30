import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { CopyForAgent } from '~/components/copy';
import { PanelSection } from '~/components/details';
import { SidePanel } from '~/components/side-panel';
import { FormError } from '~/components/states';
import { Button, Code } from '~/components/ui/primitives';
import { useAddDomain, useZones } from '~/lib/queries';

const AGENT_PROMPT = 'Set up email for notes.cafe and send me a test.';

export function AddDomainPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const add = useAddDomain();
  const zones = useZones();
  const navigate = useNavigate();
  const [sub, setSub] = useState('');
  const [zone, setZone] = useState('');
  const prefix = sub.trim().toLowerCase().replace(/\.+$/, '');
  const name = zone && (prefix ? `${prefix}.${zone}` : zone);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const d = await add.mutateAsync(name);
      setSub('');
      onClose();
      navigate({ to: '/domains/$name', params: { name: d.name } });
    } catch {
      // The error message is rendered from the mutation state below.
    }
  };

  return (
    <SidePanel
      open={open}
      title="Add domain"
      onClose={onClose}
      footer={
        <>
          <CopyForAgent prompt={AGENT_PROMPT} />
          <span className="end" />
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form="add-domain"
            disabled={add.isPending}
          >
            {add.isPending ? 'Adding…' : 'Add domain'}
          </Button>
        </>
      }
    >
      <form id="add-domain" className="flex flex-col gap-4" onSubmit={submit}>
        <label className="fld">
          Zone
          <select
            className="inp"
            required
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            disabled={!zones.data?.length}
          >
            <option value="" disabled>
              {zones.isPending
                ? 'Loading zones…'
                : zones.data?.length
                  ? 'Pick a zone'
                  : 'No zones in this account'}
            </option>
            {zones.data?.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
        <label className="fld">
          Subdomain (optional)
          <input
            className="inp mono"
            autoComplete="off"
            spellCheck={false}
            pattern="([A-Za-z0-9-]+\.)*[A-Za-z0-9-]+"
            value={sub}
            onChange={(e) => setSub(e.target.value)}
            placeholder="mail"
          />
        </label>
        {name && (
          <div className="muted">
            Sends from <b className="mono">{name}</b>
          </div>
        )}
        <FormError error={zones.error} fallback="Could not load zones." />
        <div className="muted">
          Zones on Cloudflare DNS in this account. Cloudflare Email Service writes the DKIM, SPF and
          return path records into the zone, and a DMARC record only if the domain has none.
        </div>
        <FormError error={add.error} fallback="Could not add the domain." />
      </form>
      <PanelSection title="Or ask your agent">
        <Code>{AGENT_PROMPT}</Code>
      </PanelSection>
    </SidePanel>
  );
}
