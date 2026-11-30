import { type FormEvent, useEffect, useState } from 'react';
import { Callout } from '~/components/details';
import { SidePanel } from '~/components/side-panel';
import { errorText } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { useCreateWebhook, useDomains } from '~/lib/queries';
import { WEBHOOK_EVENTS } from '~/lib/types';

export function CreateWebhookPanel({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [endpoint, setEndpoint] = useState('');
  const [domain, setDomain] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const domains = useDomains();
  const create = useCreateWebhook();

  useEffect(() => {
    if (open) return;
    setEndpoint('');
    setDomain('');
    setEvents([]);
    setError(null);
  }, [open]);

  const toggle = (e: string) =>
    setEvents((cur) => (cur.includes(e) ? cur.filter((x) => x !== e) : [...cur, e]));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    try {
      const w = await create.mutateAsync({
        endpoint: endpoint.trim(),
        events,
        domain: domain === '' ? null : domain,
      });
      onCreated(w.id);
    } catch (err) {
      setError(errorText(err, 'Could not add the webhook'));
    }
  }

  return (
    <SidePanel
      open={open}
      title="Add webhook"
      onClose={onClose}
      footer={
        <>
          <span className="end" />
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form="create-webhook"
            disabled={create.isPending || !endpoint.trim() || !events.length}
          >
            Add webhook
          </Button>
        </>
      }
    >
      <form id="create-webhook" onSubmit={submit} className="flex flex-col gap-4">
        {error && <Callout tone="bad">{error}</Callout>}
        <label className="fld">
          Endpoint URL
          <input
            className="inp mono"
            type="url"
            placeholder="https://app.dev/webhooks/sendmcp"
            pattern="https://.*"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            required
          />
        </label>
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
        <div className="fld">
          Events
          <div className="card scope">
            {WEBHOOK_EVENTS.map((ev) => (
              <div key={ev}>
                <input
                  id={`ev-${ev}`}
                  type="checkbox"
                  checked={events.includes(ev)}
                  onChange={() => toggle(ev)}
                />
                <label htmlFor={`ev-${ev}`} className="grow mono">
                  {ev}
                </label>
              </div>
            ))}
          </div>
        </div>
      </form>
    </SidePanel>
  );
}
