import { Link, Outlet } from '@tanstack/react-router';
import {
  Ban,
  Bot,
  Globe,
  Inbox,
  KeyRound,
  LayoutTemplate,
  type LucideIcon,
  Mail,
  Moon,
  Rocket,
  ScrollText,
  Settings,
  Sun,
  TriangleAlert,
  Webhook,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Logo } from '~/components/brand';
import { Card } from '~/components/ui/primitives';
import { fmtCompact, fmtNum, fmtPct } from '~/lib/format';
import { useCounts, useQuota, useSettings, useWarnings } from '~/lib/queries';
import { currentTheme, setTheme } from '~/lib/theme';
import type { Counts } from '~/lib/types';
import { cn } from '~/lib/utils';

type NavItem = { to: string; icon: LucideIcon; label: string; count?: keyof Counts };
const MAIN: NavItem[] = [
  { to: '/start', icon: Rocket, label: 'Get started' },
  { to: '/emails', icon: Mail, label: 'Emails', count: 'emails30d' },
  { to: '/inbound', icon: Inbox, label: 'Inbound', count: 'inboundUnread' },
  { to: '/domains', icon: Globe, label: 'Domains', count: 'domains' },
  { to: '/suppressions', icon: Ban, label: 'Suppressions', count: 'suppressions' },
];
const DEV: NavItem[] = [
  { to: '/logs', icon: ScrollText, label: 'Logs' },
  { to: '/keys', icon: KeyRound, label: 'API keys', count: 'keys' },
  { to: '/templates', icon: LayoutTemplate, label: 'Templates', count: 'templates' },
  { to: '/webhooks', icon: Webhook, label: 'Webhooks', count: 'webhooks' },
  { to: '/agents', icon: Bot, label: 'Agents', count: 'agents' },
];

function NavLink({ item, counts }: { item: NavItem; counts: Counts | undefined }) {
  const n = item.count && counts ? counts[item.count] : 0;
  const Icon = item.icon;
  return (
    <Link to={item.to} className="nav" activeProps={{ className: 'on' }}>
      <Icon />
      {item.label}
      {n > 0 && (
        <span className={cn('n', item.count === 'inboundUnread' && 'wait')}>{fmtCompact(n)}</span>
      )}
    </Link>
  );
}

function QuotaCard() {
  const { data: q } = useQuota();
  if (!q) return null;
  const limit = q.dailyLimit;
  return (
    <Card className="quota">
      <div className="flex justify-between text-xs">
        <span className="muted">Sent today</span>
        <b>{limit ? `${fmtNum(q.sentToday)} / ${fmtNum(limit)}` : fmtNum(q.sentToday)}</b>
      </div>
      {limit ? (
        <div className="meter">
          <i style={{ width: `${Math.min(100, (q.sentToday / limit) * 100)}%` }} />
        </div>
      ) : null}
    </Card>
  );
}

function ThemeToggle() {
  const [theme, set] = useState(currentTheme);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="nav"
      onClick={() => {
        setTheme(next);
        set(next);
      }}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
      Theme
    </button>
  );
}

/** Bounce or complaint rate over the limit: shown on every screen until it drops. */
function WarningsBanner() {
  const { data } = useWarnings();
  if (!data?.length) return null;
  return (
    <>
      {data.map((w) => (
        <Card key={`${w.project}-${w.kind}`} className="banner" role="status">
          <TriangleAlert className={w.level === 'paused' ? 'bad-i' : 'text-warning'} />
          <div className="grow">
            <b>
              {w.kind === 'bounce' ? 'Bounce' : 'Complaint'} rate {fmtPct(w.rate)} on {w.domain}
            </b>
            <span className="muted">
              {' · '}
              {w.level === 'paused'
                ? 'sending is paused for this project'
                : 'sending pauses if it keeps rising'}
            </span>
          </div>
          <Link to="/domains/$name" params={{ name: w.domain }} className="btn sm">
            Open domain
          </Link>
        </Card>
      ))}
    </>
  );
}

const Section = ({ children }: { children: ReactNode }) => <div className="sect">{children}</div>;

export function Shell() {
  const { data: counts } = useCounts();
  const version = useSettings().data?.version;
  return (
    <div className="app">
      <nav className="side" aria-label="Main">
        <Logo />
        {MAIN.map((i) => (
          <NavLink key={i.to} item={i} counts={counts} />
        ))}
        <Section>Developers</Section>
        {DEV.map((i) => (
          <NavLink key={i.to} item={i} counts={counts} />
        ))}
        <div className="grow" />
        <QuotaCard />
        <Link to="/settings" className="nav" activeProps={{ className: 'on' }}>
          <Settings />
          Settings
        </Link>
        <ThemeToggle />
        <div className="by">
          {version && `v${version} · `}open source by{' '}
          <a href="https://agentfirsthq.com" target="_blank" rel="noreferrer">
            agentfirsthq
          </a>{' '}
          ·{' '}
          <a href="https://seoagentmcp.com" target="_blank" rel="noreferrer">
            seoagentmcp
          </a>
        </div>
      </nav>
      <main>
        <WarningsBanner />
        <Outlet />
      </main>
    </div>
  );
}
