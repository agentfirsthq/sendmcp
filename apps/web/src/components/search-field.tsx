import { Search } from 'lucide-react';
import { useEffect, useRef } from 'react';

/** Toolbar search. Commits on Enter or blur, so the URL changes once per search, not per key. */
export function SearchField({
  value,
  label,
  onCommit,
}: {
  value: string | undefined;
  label: string;
  onCommit: (q: string | undefined) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // The URL can change from outside (Clear filters, back button): mirror it without remounting.
  useEffect(() => {
    if (ref.current && ref.current.value.trim() !== (value ?? '')) ref.current.value = value ?? '';
  }, [value]);
  const commit = (raw: string) => {
    const q = raw.trim();
    if (q !== (value ?? '')) onCommit(q || undefined);
  };
  return (
    <span className="tsearch">
      <Search />
      <input
        ref={ref}
        type="search"
        defaultValue={value ?? ''}
        placeholder={label}
        aria-label={label}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget.value)}
      />
    </span>
  );
}
