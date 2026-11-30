import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from '~/components/badges';
import { CopyButton, CopyForAgent } from '~/components/copy';
import { Callout, KV, PanelSection, Timeline } from '~/components/details';
import { confirmDialog } from '~/components/dialog';
import { MailBody } from '~/components/mail-body';
import { SidePanel } from '~/components/side-panel';
import { Gate } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { fmtDateTime } from '~/lib/format';
import { useCancelEmail, useEmail } from '~/lib/queries';
import type { EmailDetail } from '~/lib/types';

/** One sent email: envelope, bounce explanation, event history and the body. */
export function EmailPanel({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const query = useEmail(id);
  const email = query.data;
  const cancel = useCancelEmail();

  return (
    <SidePanel
      open={Boolean(id)}
      title={email?.subject}
      badge={email ? <StatusBadge status={email.status} /> : undefined}
      onClose={onClose}
      footer={
        email && id ? (
          <>
            <CopyButton text={id}>Copy ID</CopyButton>
            {email.status === 'scheduled' && (
              <Button
                variant="ghost"
                size="sm"
                disabled={cancel.isPending}
                onClick={async () => {
                  if (
                    await confirmDialog(
                      'Cancel this scheduled email? It will not be sent.',
                      'Cancel send',
                      true,
                    )
                  )
                    cancel.mutate(id);
                }}
              >
                Cancel send
              </Button>
            )}
            <span className="end" />
            <CopyForAgent
              prompt={`Why did ${id} end as ${email.status}? Use emails_get and bounce_explain.`}
            />
          </>
        ) : undefined
      }
    >
      <Gate q={query}>{(data) => <EmailBody email={data} />}</Gate>
    </SidePanel>
  );
}

function EmailBody({ email }: { email: EmailDetail }) {
  const idNode = <span className="mono">{email.id}</span>;
  const logNode: ReactNode = email.logId ? (
    <Link to="/logs" search={{ open: email.logId }} className="mono">
      POST /emails · {email.logId}
    </Link>
  ) : undefined;
  const rows: [string, ReactNode][] = [
    ['From', email.from],
    ['To', email.to],
    ['ID', idNode],
    ['Key', email.keyName],
    ['Scheduled', email.scheduledAt ? fmtDateTime(email.scheduledAt) : undefined],
    ['Log', logNode],
  ];

  return (
    <>
      <KV rows={rows} />
      {email.bounce && (
        <Callout tone="bad">
          <b>{email.bounce.summary}</b>
          <div className="mono my-1">{email.bounce.smtp}</div>
          {email.bounce.advice}
        </Callout>
      )}
      <PanelSection title="Events">
        <Timeline events={email.events} />
      </PanelSection>
      <MailBody html={email.html} text={email.text} />
    </>
  );
}
