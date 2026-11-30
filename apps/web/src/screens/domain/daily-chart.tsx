import { fmtDate, fmtNum } from '~/lib/format';
import type { DailyStat } from '~/lib/types';

const SERIES = [
  { key: 'sent', label: 'Sent', tone: 'var(--accent)' },
  { key: 'delivered', label: 'Delivered', tone: 'var(--success)' },
  { key: 'bounced', label: 'Bounced', tone: 'var(--warning)' },
  { key: 'complained', label: 'Complained', tone: 'var(--danger)' },
] as const;

/** One small bar chart per stage over the last 30 days, each on its own scale. */
export function DailyChart({ days }: { days: DailyStat[] }) {
  return (
    <div className="daily">
      {SERIES.map((s) => {
        const values = days.map((d) => d[s.key]);
        const max = Math.max(1, ...values);
        return (
          <figure key={s.key} style={{ '--tone': s.tone } as React.CSSProperties}>
            <figcaption>
              {s.label}
              <b>{fmtNum(values.reduce((a, b) => a + b, 0))}</b>
            </figcaption>
            <div className="bars" role="img" aria-label={`${s.label} per day, last 30 days`}>
              {days.map((d) => (
                <i
                  key={d.date}
                  className={d[s.key] ? undefined : 'zero'}
                  style={{ height: `${(d[s.key] / max) * 100}%` }}
                  title={`${fmtDate(d.date)}: ${fmtNum(d[s.key])}`}
                />
              ))}
            </div>
          </figure>
        );
      })}
    </div>
  );
}
