import type { LucideIcon } from 'lucide-react';
import { Popover } from '~/components/ui/primitives';

/**
 * One filter in the bar: "Domain: All" that opens a list of choices.
 * `value` undefined means no filter; the first entry ("All"/"Any") clears it.
 */
export function FilterChip<T extends string>({
  icon: Icon,
  label,
  anyLabel = 'All',
  value,
  options,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  anyLabel?: string;
  value: T | undefined;
  options: readonly (T | { value: T; label: string })[];
  onChange: (v: T | undefined) => void;
}) {
  const items = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  const current = items.find((o) => o.value === value)?.label ?? anyLabel;
  const choice = (v: T | undefined, text: string) => (
    <label key={v ?? ''} className="pop-check">
      <input type="radio" checked={value === v} onChange={() => onChange(v)} />
      {text}
    </label>
  );
  return (
    <Popover
      align="start"
      label={
        <>
          <Icon />
          {label} <b>{current}</b>
        </>
      }
    >
      <fieldset className="pop-field">
        <legend>{label}</legend>
        {choice(undefined, anyLabel)}
        {items.map((o) => choice(o.value, o.label))}
      </fieldset>
    </Popover>
  );
}
