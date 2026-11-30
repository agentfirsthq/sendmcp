import { cva, type VariantProps } from 'class-variance-authority';
import {
  Activity,
  Asterisk,
  Bot,
  CodeXml,
  Ellipsis,
  Hexagon,
  MousePointer2,
  Plug,
  Sparkle,
  SquareTerminal,
  User,
  Waves,
  Zap,
} from 'lucide-react';
import { type ComponentProps, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { cn } from '~/lib/utils';

// Thin React wrappers over the prototype classes (styles/primitives.css, @layer components).

const button = cva('btn', {
  variants: {
    variant: { default: '', primary: 'primary', ghost: 'ghost' },
    size: { default: '', sm: 'sm' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});
export function Button({
  className,
  variant,
  size,
  type = 'button',
  ...p
}: ComponentProps<'button'> & VariantProps<typeof button>) {
  return <button type={type} className={cn(button({ variant, size }), className)} {...p} />;
}

export type Tone = 'ok' | 'bad' | 'warn' | 'info' | undefined;
export function Badge({ tone, className, ...p }: ComponentProps<'span'> & { tone?: Tone }) {
  return <span className={cn('badge', tone, className)} {...p} />;
}

export function Card({ className, ...p }: ComponentProps<'div'>) {
  return <div className={cn('card', className)} {...p} />;
}

export function Switch(p: Omit<ComponentProps<'input'>, 'type'>) {
  return <input type="checkbox" className="switch" {...p} />;
}

export function Code({ className, ...p }: ComponentProps<'div'>) {
  return <div className={cn('code', className)} {...p} />;
}

export function Tabs<T extends string>({
  value,
  items,
  onChange,
}: {
  value: T;
  items: readonly (T | { value: T; label: ReactNode })[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => {
        const { value: v, label } = typeof it === 'string' ? { value: it, label: it } : it;
        return (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={v === value}
            className={cn('tab', v === value && 'on')}
            onClick={() => onChange(v)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Icons a site usually serves at its root, best first. */
const ICON_PATHS = ['/apple-touch-icon.png', '/favicon.ico'];

/**
 * The domain's own icon, loaded straight from the site (no third-party favicon service),
 * falling back to a hashed letter tile.
 * note: the site is the last two labels, which is wrong for co.uk-style suffixes; pass the
 * stored zone name instead if that matters.
 */
export function Fav({ domain, size }: { domain: string; size?: number }) {
  const [attempt, setAttempt] = useState(0);
  const site = domain.split('.').slice(-2).join('.');
  const dim = size ? { width: size, height: size } : {};
  const path = ICON_PATHS[attempt];
  if (path)
    return (
      <img
        className="fav img"
        style={dim}
        src={`https://${site}${path}`}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setAttempt(attempt + 1)}
      />
    );
  let h = 0;
  for (const c of domain) h = (h * 31 + c.charCodeAt(0)) % 360;
  const style = {
    background: `oklch(0.6 0.15 ${h})`,
    ...(size ? { ...dim, fontSize: size / 2 } : {}),
  };
  return (
    <span className="fav" style={style} aria-hidden>
      {domain.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * Known MCP clients: how to spot one in a client name, its display name, tile tint and glyph.
 * Glyphs are lucide icons, so the tiles match every other icon in the dashboard. Order matters:
 * the first pattern that matches wins.
 */
const CLIENTS = [
  { kind: 'claude', test: /claude/i, name: 'Claude Code', Icon: Asterisk },
  { kind: 'cursor', test: /cursor/i, name: 'Cursor', Icon: MousePointer2 },
  { kind: 'codex', test: /codex/i, name: 'Codex', Icon: SquareTerminal },
  { kind: 'chatgpt', test: /chatgpt|openai/i, name: 'ChatGPT', Icon: Hexagon },
  { kind: 'gemini', test: /gemini/i, name: 'Gemini', Icon: Sparkle },
  { kind: 'windsurf', test: /windsurf|codeium/i, name: 'Windsurf', Icon: Waves },
  { kind: 'vscode', test: /copilot|vs ?code|visual studio/i, name: 'VS Code', Icon: CodeXml },
  { kind: 'zed', test: /\bzed\b/i, name: 'Zed', Icon: Zap },
  { kind: 'cline', test: /cline|roo|continue|kilo/i, name: '', Icon: Bot },
] as const;

const client = (who: string) => {
  if (who === 'me') return { kind: 'me', name: 'You', Icon: User };
  if (who === 'system') return { kind: 'sys', name: 'Monitoring', Icon: Activity };
  const known = CLIENTS.find((c) => c.test.test(who));
  return known
    ? { kind: known.kind, name: known.name || who, Icon: known.Icon }
    : { kind: 'mcp', name: who, Icon: Plug };
};

/** The tile for whoever acted: an agent client, you, or monitoring. */
export function Av({ who, size }: { who: string; size?: number }) {
  const { kind, name, Icon } = client(who);
  return (
    <span
      className={cn('av', kind)}
      title={name}
      role="img"
      aria-label={name}
      {...(size ? { style: { width: size, height: size } } : {})}
    >
      <Icon strokeWidth={2.25} aria-hidden />
    </span>
  );
}

export const actorName = (who: string) => client(who).name;

/** A button that opens a panel below it; closes on Escape or a click outside. */
export function Popover({
  label,
  children,
  align = 'end',
}: {
  label: ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="pop" ref={ref}>
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </Button>
      {open && <div className={cn('pop-panel', align)}>{children}</div>}
    </div>
  );
}

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean };

/**
 * The "…" menu at the end of a table row. A native popover: it sits in the top layer, so the
 * table's scroll box never clips it, and Escape or a click outside closes it. Clicks inside do
 * not reach the row.
 */
export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = () => {
    const b = btn.current?.getBoundingClientRect();
    const m = menu.current;
    if (!b || !m) return;
    const below = b.bottom + 4 + m.offsetHeight <= innerHeight;
    m.style.top = `${below ? b.bottom + 4 : b.top - 4 - m.offsetHeight}px`;
    m.style.left = `${Math.max(8, b.right - m.offsetWidth)}px`;
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops row clicks, the controls inside are buttons
    <span
      className="inline-flex"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button
        ref={btn}
        type="button"
        className="btn ghost sm"
        popoverTarget={id}
        aria-label={label}
        title={label}
      >
        <Ellipsis />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        className="card menu"
        onToggle={(e) => (e as unknown as ToggleEvent).newState === 'open' && place()}
      >
        {items.map((i) => (
          <button
            key={i.label}
            type="button"
            role="menuitem"
            className={cn(i.danger && 'bad')}
            onClick={() => {
              menu.current?.hidePopover();
              i.onSelect();
            }}
          >
            {i.label}
          </button>
        ))}
      </div>
    </span>
  );
}
