import { X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Button } from '~/components/ui/primitives';
import { cn } from '~/lib/utils';

/**
 * Right-hand detail panel. Always mounted so it can slide; `open` toggles it.
 * Escape closes it. `footer` holds the actions; put the trailing ones in <span className="end">.
 */
export function SidePanel({
  open,
  title,
  badge,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title?: ReactNode;
  badge?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <aside className={cn('panel', open && 'on')} aria-hidden={!open} inert={!open}>
      <header>
        <b className="trunc">{title}</b>
        {badge}
        <span className="flex-1" />
        <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="body">{open && children}</div>
      {open && footer && <footer>{footer}</footer>}
    </aside>
  );
}
