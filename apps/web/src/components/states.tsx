import type { UseQueryResult } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { CopyForAgent } from '~/components/copy';
import { Callout } from '~/components/details';
import { Button } from '~/components/ui/primitives';
import { ApiError } from '~/lib/api';
import { cn } from '~/lib/utils';

/** Day-1 or no-match state: what is missing, and a prompt that makes the agent fix it. */
export function Empty({
  title,
  children,
  prompt,
  action,
  onClear,
}: {
  title: string;
  children?: ReactNode;
  prompt?: string;
  action?: ReactNode;
  /** Shows a "Clear filters" button. Pass it only while a filter is on. */
  onClear?: (() => void) | false | undefined;
}) {
  return (
    <div className="empty">
      <b>{title}</b>
      {children}
      {(prompt || action || onClear) && (
        <div className="flex gap-2">
          {action}
          {onClear && (
            <Button size="sm" onClick={onClear}>
              Clear filters
            </Button>
          )}
          {prompt && <CopyForAgent prompt={prompt} />}
        </div>
      )}
    </div>
  );
}

/** The message to show for a failed query or mutation. */
export const errorText = (error: unknown, fallback = 'Something went wrong') =>
  error instanceof Error ? error.message : fallback;

/** A failed form submit or a query a form depends on. Renders nothing without an error. */
export const FormError = ({ error, fallback }: { error: unknown; fallback?: string }) =>
  error ? <Callout tone="bad">{errorText(error, fallback)}</Callout> : null;

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg =
    error instanceof ApiError
      ? `${error.status} ${error.name}: ${error.message}`
      : errorText(error);
  return (
    <div className="empty" role="alert">
      <b>Could not load this</b>
      <span className="mono muted">{msg}</span>
      {retry && (
        <Button size="sm" onClick={retry}>
          <RotateCw />
          Retry
        </Button>
      )}
    </div>
  );
}

/** Widths cycle so stacked bars read as text, not a striped box. */
const WIDTHS = ['92%', '64%', '80%', '48%', '72%'];

/** Placeholder lines shaped like the content that is loading. Fades in after a beat, so fast loads show nothing. */
export const Skeleton = ({ lines = 4, className }: { lines?: number; className?: string }) => (
  <div className={cn('skel-block', className)} role="status" aria-busy aria-label="Loading">
    {Array.from({ length: lines }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
      <span key={i} className="skel" style={{ width: WIDTHS[i % WIDTHS.length] }} />
    ))}
  </div>
);

/** Lines inside a card, for pages whose content is one card. */
export const CardSkeleton = ({ lines = 6 }: { lines?: number }) => (
  <div className="card">
    <Skeleton lines={lines} />
  </div>
);

/** A page-shaped placeholder: a row of stat tiles over a card of lines. */
export const PageSkeleton = () => (
  <div className="flex flex-col gap-3" role="status" aria-busy aria-label="Loading">
    <div className="skel-tiles">
      {[0, 1, 2].map((i) => (
        <div key={i} className="card skel-tile">
          <span className="skel" style={{ width: '40%' }} />
          <span className="skel skel-lg" style={{ width: '60%' }} />
        </div>
      ))}
    </div>
    <div className="card">
      <Skeleton lines={5} />
    </div>
  </div>
);

/** Loading, error or the data of one query: the three states every screen and panel shows. */
export function Gate<T>({
  q,
  children,
  skeleton = <Skeleton />,
}: {
  q: Pick<UseQueryResult<T>, 'data' | 'error' | 'isPending' | 'refetch'>;
  children: (data: T) => ReactNode;
  /** What shows while the query is pending. Defaults to a few text lines. */
  skeleton?: ReactNode;
}) {
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  if (q.isPending) return skeleton;
  return q.data === undefined ? null : children(q.data);
}
