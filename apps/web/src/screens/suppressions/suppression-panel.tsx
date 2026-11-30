import { Link } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';
import { ProjectTag } from '~/components/badges';
import { CopyForAgent } from '~/components/copy';
import { Callout, KV, PanelSection } from '~/components/details';
import { confirmDialog } from '~/components/dialog';
import { SidePanel } from '~/components/side-panel';
import { Badge, Button } from '~/components/ui/primitives';
import { capitalize, fmtDateTime } from '~/lib/format';
import { useRemoveSuppression } from '~/lib/queries';
import type { Suppression } from '~/lib/types';

export function SuppressionPanel({
  item,
  onClose,
}: {
  item: Suppression | undefined;
  onClose: () => void;
}) {
  const remove = useRemoveSuppression();

  const onRemove = async () => {
    if (!item) return;
    const ok = await confirmDialog(
      `Remove ${item.email} from suppressions? A hard bounce will bounce again and hurts your sender reputation.`,
      'Remove',
      true,
    );
    if (!ok) return;
    remove.mutate(item.id, { onSuccess: onClose });
  };

  return (
    <SidePanel
      open={Boolean(item)}
      title={item?.email}
      badge={item && <Badge tone="warn">{capitalize(item.origin)}</Badge>}
      onClose={onClose}
      footer={
        item && (
          <>
            <Button
              size="sm"
              className="text-danger"
              onClick={onRemove}
              disabled={remove.isPending}
            >
              Remove
            </Button>
            <span className="end" />
            <CopyForAgent prompt={`Explain why ${item.email} is suppressed with bounce_explain.`} />
          </>
        )
      }
    >
      {item && (
        <>
          <KV
            rows={[
              ['Origin', capitalize(item.origin)],
              ['Domain', <ProjectTag key="domain" domain={item.domain} />],
              ['Added', fmtDateTime(item.addedAt)],
              [
                'Email',
                item.emailId ? (
                  <Link key="email" to="/emails" search={{ open: item.emailId }}>
                    View email
                  </Link>
                ) : undefined,
              ],
            ]}
          />
          {item.explanation && (
            <Callout icon={Sparkles}>
              <b>bounce_explain</b>
              <br />
              {item.explanation}
            </Callout>
          )}
          <PanelSection title="Reason">
            <pre className="code m-0 whitespace-pre-wrap">{item.reason}</pre>
          </PanelSection>
        </>
      )}
    </SidePanel>
  );
}
