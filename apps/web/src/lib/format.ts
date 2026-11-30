// Display formatting shared by every screen. Locale is fixed to en-US: the UI copy is English.

const num = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const dayTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const time = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export const fmtNum = (n: number) => num.format(n);
/** 1 → "1 key", 3 → "3 keys" */
export const count = (n: number, word: string, many = `${word}s`) =>
  `${fmtNum(n)} ${n === 1 ? word : many}`;
/** 2418 → "2.4k" for sidebar counters */
export const fmtCompact = (n: number) => compact.format(n).toLowerCase();
/** 0.006 → "0.6%"; null → "—" */
export const fmtPct = (r: number | null) =>
  r == null ? '—' : `${(r * 100).toFixed(r < 0.001 && r > 0 ? 2 : 1).replace(/\.0$/, '')}%`;
export const fmtDate = (iso: string) => day.format(new Date(iso));
export const fmtDateTime = (iso: string) => dayTime.format(new Date(iso));
export const fmtTime = (iso: string) => time.format(new Date(iso));
export const fmtBytes = (b: number) =>
  b < 1024
    ? `${b} B`
    : b < 1024 ** 2
      ? `${Math.round(b / 1024)} KB`
      : `${Math.round(b / 1024 ** 2)} MB`;

/** "2 min ago", "3 h ago", "Yesterday", then "Nov 21". Future times read as "Nov 24, 09:00". */
export function fmtAgo(iso: string, now = Date.now()) {
  const diff = now - Date.parse(iso);
  if (diff < 0) return fmtDateTime(iso);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return 'Yesterday';
  return fmtDate(iso);
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
