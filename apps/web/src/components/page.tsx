import { Link } from '@tanstack/react-router';
import { CodeXml } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button, Code } from '~/components/ui/primitives';

/**
 * Screen header: optional crumb, title, muted subtitle, right-aligned actions.
 * `api` is a snippet of the MCP calls that do the same; it adds an "API" toggle.
 */
export function PageHead({
  title,
  sub,
  crumb,
  lead,
  actions,
  api,
}: {
  title: ReactNode;
  sub?: ReactNode;
  crumb?: { label: string; to: string };
  /** Shown between crumb and title, e.g. a favicon. */
  lead?: ReactNode;
  actions?: ReactNode;
  api?: ReactNode;
}) {
  const [showApi, setShowApi] = useState(false);
  return (
    <>
      <div className="head">
        {crumb && (
          <>
            <Link to={crumb.to} className="crumb">
              {crumb.label}
            </Link>
            <span className="slash">/</span>
          </>
        )}
        {lead}
        <h1>{title}</h1>
        {sub && <span className="muted">{sub}</span>}
        <span className="sp" />
        {actions}
        {api && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={showApi}
            onClick={() => setShowApi(!showApi)}
          >
            <CodeXml />
            API
          </Button>
        )}
      </div>
      {api && showApi && (
        <div className="apibox">
          <Code>{api}</Code>
        </div>
      )}
    </>
  );
}

/** Filter row under the head: tabs, chips, search. */
export const Bar = ({ children }: { children: ReactNode }) => <div className="bar">{children}</div>;

/** Content area with the page gutter. */
export const Page = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={className ? `page ${className}` : 'page'}>{children}</div>
);
