import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useState } from 'react';
import { HttpBadge } from '~/components/badges';
import { CopyButton } from '~/components/copy';
import { confirmDialog } from '~/components/dialog';
import { FormError } from '~/components/states';
import { Button, Card } from '~/components/ui/primitives';
import {
  useAddInboundAddress,
  useRemoveInboundAddress,
  useSendInboundTest,
  useSetInbound,
} from '~/lib/queries';
import type { DomainDetail } from '~/lib/types';

/** Inbound on the `in.` subdomain: on/off, the routed addresses, and the webhook. */
export function ReceivingCard({ name, detail }: { name: string; detail: DomainDetail }) {
  const toggle = useSetInbound();
  const add = useAddInboundAddress();
  const remove = useRemoveInboundAddress();
  const test = useSendInboundTest();
  const [local, setLocal] = useState('');
  const sub = detail.inbound ?? `in.${name}`;

  const setOn = async (enabled: boolean) => {
    const ask = enabled
      ? `Turn on inbound for ${name}? Mail to test@${sub} lands in the inbox. Your ${name} MX records stay as they are.`
      : `Turn off inbound for ${name}? Every address on ${sub} stops receiving. Received messages are kept.`;
    if (await confirmDialog(ask, enabled ? 'Turn on' : 'Turn off', !enabled))
      toggle.mutate({ name, enabled });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await add.mutateAsync({ name, address: local.trim() });
      setLocal('');
    } catch {
      // The error message is rendered from the mutation state below.
    }
  };

  return (
    <Card className="w">
      <header>
        <h2>Receiving</h2>
      </header>
      <div className="set-rows">
        <div className="row">
          <div className="grow">
            <b>{detail.inboundEnabled ? `Inbound on ${sub}` : 'Inbound off'}</b>
            <div className="sub">
              {detail.inboundEnabled
                ? 'Mail to the addresses below lands in the inbox'
                : `Receives on ${sub}, never on ${name} itself`}
            </div>
          </div>
          <Button
            size="sm"
            disabled={toggle.isPending}
            onClick={() => setOn(!detail.inboundEnabled)}
          >
            {detail.inboundEnabled ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
        {detail.inboundEnabled &&
          detail.inboundAddresses.map((address) => (
            <div className="row" key={address}>
              <span className="mono grow min-w-0 truncate">{address}</span>
              <CopyButton text={address} />
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove ${address}`}
                disabled={remove.isPending}
                onClick={async () => {
                  if (await confirmDialog(`Stop receiving at ${address}?`, 'Remove', true))
                    remove.mutate({ name, address });
                }}
              >
                <X size={14} />
              </Button>
            </div>
          ))}
        {detail.inboundEnabled && (
          <form className="row" onSubmit={submit}>
            <input
              required
              className="inp grow"
              value={local}
              onChange={(e) => setLocal(e.target.value)}
              placeholder="support"
              aria-label="New address"
            />
            <span className="mono muted">@{sub}</span>
            <Button size="sm" type="submit" disabled={add.isPending}>
              Add address
            </Button>
          </form>
        )}
        {detail.inboundEnabled && (
          <div className="row">
            <div className="grow">
              <b>Send a test</b>
              <div className="sub">
                {test.data ? (
                  <>
                    Sent to <span className="mono">{test.data.to}</span>.{' '}
                    <Link to="/inbound" search={{ address: test.data.to }}>
                      Open in Inbound
                    </Link>{' '}
                    — it arrives within a minute.
                  </>
                ) : (
                  `Mails ${detail.inboundAddresses[0] ?? `test@${sub}`} from ${name} and checks the round trip`
                )}
              </div>
            </div>
            <Button size="sm" disabled={test.isPending} onClick={() => test.mutate(name)}>
              {test.isPending ? 'Sending…' : 'Send a test'}
            </Button>
          </div>
        )}
        <FormError
          error={toggle.error ?? add.error ?? remove.error ?? test.error}
          fallback="Cloudflare did not accept the change."
        />
        <div className="row">
          <div className="grow">
            <b>Webhook</b>
          </div>
          {detail.webhook ? (
            <Link
              to="/webhooks"
              search={{ open: detail.webhook.id }}
              className="flex min-w-0 items-center gap-2"
            >
              {detail.webhook.status && <HttpBadge status={detail.webhook.status} />}
              <span className="mono min-w-0 truncate" title={detail.webhook.url}>
                {detail.webhook.url}
              </span>
            </Link>
          ) : (
            <Link to="/webhooks" search={{ create: true }} className="muted">
              Add a webhook for email.received
            </Link>
          )}
        </div>
      </div>
    </Card>
  );
}
