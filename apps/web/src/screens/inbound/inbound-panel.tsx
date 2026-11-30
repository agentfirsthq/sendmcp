import { Link } from '@tanstack/react-router';
import { HttpBadge } from '~/components/badges';
import { CopyButton, CopyForAgent } from '~/components/copy';
import { KV } from '~/components/details';
import { MailBody } from '~/components/mail-body';
import { SidePanel } from '~/components/side-panel';
import { Gate } from '~/components/states';
import { Badge } from '~/components/ui/primitives';
import { fmtBytes, fmtDateTime } from '~/lib/format';
import { useInboundMessage } from '~/lib/queries';

export function InboundPanel({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const q = useInboundMessage(id);
  const m = q.data;

  return (
    <SidePanel
      open={Boolean(id)}
      title={m?.subject ?? ''}
      badge={m ? <Badge tone="info">Received</Badge> : undefined}
      onClose={onClose}
      footer={
        <>
          <CopyButton text={id ?? ''}>Copy ID</CopyButton>
          {id && (
            <a className="btn sm" href={`/api/inbound/${encodeURIComponent(id)}/raw`} download>
              Download .eml
            </a>
          )}
          <span className="end" />
          <CopyForAgent prompt={`Read inbound_get("${id}") and draft a reply.`} />
        </>
      }
    >
      <Gate q={q}>
        {(data) => (
          <>
            <KV
              rows={[
                ['From', data.from],
                [
                  'To',
                  <span key="to" className="mono">
                    {data.to}
                  </span>,
                ],
                [
                  'ID',
                  <span key="id" className="mono">
                    {data.id}
                  </span>,
                ],
                ['Received', fmtDateTime(data.receivedAt)],
                ['Size', fmtBytes(data.sizeBytes)],
                [
                  'Webhook',
                  data.webhook ? (
                    <Link key="wh" to="/webhooks" search={{ open: data.webhook.id }}>
                      {data.webhook.status ? <HttpBadge status={data.webhook.status} /> : 'Pending'}{' '}
                      <span className="mono muted">{data.webhook.url}</span>
                    </Link>
                  ) : (
                    'None'
                  ),
                ],
              ]}
            />
            <MailBody html={data.html} text={data.text} />
          </>
        )}
      </Gate>
    </SidePanel>
  );
}
