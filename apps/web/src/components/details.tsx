import {
  Ban,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  CircleX,
  Clock,
  Eye,
  Hourglass,
  Info,
  type LucideIcon,
  MailCheck,
  MousePointerClick,
  PenLine,
  Plus,
  Send,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { fmtDateTime } from '~/lib/format';
import type { TimelineEvent } from '~/lib/types';
import { cn } from '~/lib/utils';

/** Label/value list for panels and detail pages. Rows with an undefined value are skipped. */
export function KV({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="kv">
      {rows
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

const EVENT_ICON: Record<TimelineEvent['type'], typeof Send> = {
  added: Plus,
  written: PenLine,
  verified: ShieldCheck,
  ready: CircleCheck,
  scheduled: CalendarClock,
  canceled: CircleSlash,
  queued: Hourglass,
  sent: Send,
  delivered: MailCheck,
  opened: Eye,
  clicked: MousePointerClick,
  delayed: Clock,
  bounced: CircleAlert,
  complained: TriangleAlert,
  failed: CircleX,
  suppressed: Ban,
};

/** Vertical event history, oldest first as given. */
export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <div className="tl">
      {events.map((e) => {
        const Icon = EVENT_ICON[e.type];
        return (
          <div className="e" key={`${e.type}-${e.at}`}>
            <Icon />
            <div>
              <div>
                {e.label}
                {e.detail && <span className="muted break-all"> · {e.detail}</span>}
              </div>
              <div className="when">{fmtDateTime(e.at)}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Highlighted note. `bad` is for bounces and errors. */
export function Callout({
  tone,
  icon,
  children,
}: {
  tone?: 'bad';
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const Icon = icon ?? (tone === 'bad' ? CircleAlert : Info);
  return (
    <div className={cn('callout', tone === 'bad' && 'bad-c')}>
      <Icon />
      <div>{children}</div>
    </div>
  );
}

/** Section heading inside a side panel body. */
export const PanelSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="m-0 text-xs font-medium text-muted">{title}</h3>
    {children}
  </section>
);
