import { type ReactNode, useState } from 'react';
import { Steps } from '~/components/brand';
import { C, K, S } from '~/components/code';
import { CopyButton } from '~/components/copy';
import { Callout } from '~/components/details';
import { Page, PageHead } from '~/components/page';
import { CardSkeleton, Gate } from '~/components/states';
import { Card, Code, Tabs } from '~/components/ui/primitives';
import { fmtCompact } from '~/lib/format';
import { useAgents, useCounts, useDomains, useProjects, useSettings } from '~/lib/queries';
import type { Settings } from '~/lib/types';

type Client = 'Claude Code' | 'Cursor' | 'Codex' | 'Other';

const CLIENTS: readonly Client[] = ['Claude Code', 'Cursor', 'Codex', 'Other'];

const SNIPPETS: Record<
  Client,
  { text: (url: string) => string; node: (url: string) => ReactNode }
> = {
  'Claude Code': {
    text: (url) => `claude mcp add --transport http sendmcp ${url}`,
    node: (url) => (
      <>
        <K>claude</K> mcp add --transport http sendmcp <S>{url}</S>
      </>
    ),
  },
  Cursor: {
    text: (url) => `// ~/.cursor/mcp.json\n{ "mcpServers": { "sendmcp": { "url": "${url}" } } }`,
    node: (url) => (
      <>
        <C>{'// ~/.cursor/mcp.json'}</C>
        {'\n'}
        {'{ '}
        <S>"mcpServers"</S>
        {': { '}
        <S>"sendmcp"</S>
        {': { '}
        <S>"url"</S>
        {': '}
        <S>"{url}"</S>
        {' } } }'}
      </>
    ),
  },
  Codex: {
    text: (url) => `codex mcp add sendmcp --url ${url}`,
    node: (url) => (
      <>
        <K>codex</K> mcp add sendmcp --url <S>{url}</S>
      </>
    ),
  },
  Other: {
    text: (url) => `Settings → Connectors → Add custom connector\nURL: ${url}`,
    node: (url) => (
      <>
        <C>Settings → Connectors → Add custom connector</C>
        {'\n'}
        {'URL: '}
        <S>{url}</S>
      </>
    ),
  },
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const STEP_NAMES = [
  'Deploy',
  'Cloudflare checks',
  'Connect agent',
  'Add domain',
  'First delivered email',
];

export function StartScreen() {
  const settings = useSettings();

  return (
    <>
      <PageHead
        title="Get started"
        sub={
          settings.data &&
          `Deployed to your Cloudflare account · ${hostOf(settings.data.workerUrl)}`
        }
      />
      <Page className="max-w-[880px] pt-4">
        <Gate q={settings} skeleton={<CardSkeleton />}>
          {(s) => <StartBody s={s} />}
        </Gate>
      </Page>
    </>
  );
}

function StartBody({ s }: { s: Settings }) {
  const agents = useAgents();
  const domains = useDomains();
  const counts = useCounts();
  const projects = useProjects();
  const [client, setClient] = useState<Client>('Claude Code');

  const url = `${s.workerUrl.replace(/\/$/, '')}/mcp`;
  const snippet = SNIPPETS[client];
  const hasAgents = (agents.data?.length ?? 0) > 0;
  const stepsDone = [
    true,
    true,
    hasAgents,
    (domains.data?.length ?? 0) > 0,
    (counts.data?.emails30d ?? 0) > 0,
  ];
  const next = stepsDone.findIndex((d) => !d);

  return (
    <>
      <div className="mb-4">
        <Steps names={STEP_NAMES} current={next === -1 ? 6 : next + 1} />
      </div>

      <Card className="w">
        <header>
          <h2>Connect your agent</h2>
          <span className="muted">OAuth 2.1 · you approve once in the browser</span>
        </header>
        <Tabs value={client} items={CLIENTS} onChange={setClient} />
        <div className="mt-3">
          <Code>{snippet.node(url)}</Code>
        </div>
        <div className="mt-2 flex justify-end">
          <CopyButton text={snippet.text(url)}>Copy snippet</CopyButton>
        </div>
        <div className="muted mt-2.5 text-xs">
          Then ask it:{' '}
          <span className="text-foreground">
            “set up email for shipfast.app and send me a test”
          </span>
          . The agent adds the domain, writes DNS into your Cloudflare zone and waits for
          verification.
        </div>
        {!hasAgents && (
          <Card className="status mt-3">
            <span className="pulse" />
            <b>Waiting for the first call…</b>
            <span className="muted">
              No call after 2 min? In Claude Code run <span className="mono">/mcp</span> → sendmcp →
              Authenticate.
            </span>
          </Card>
        )}
      </Card>

      <div className="two mt-3 grid gap-3 md:grid-cols-2">
        <Card className="w">
          <header>
            <h2>Or keep your Resend code</h2>
          </header>
          <Code>
            <C># .env — the Resend SDK, pointed at your Worker</C>
            {'\n'}
            {'RESEND_BASE_URL='}
            <S>{s.workerUrl}</S>
            {'\n'}
            {'RESEND_API_KEY='}
            <S>sm_live_••••••••</S>
          </Code>
          <div className="muted mt-2.5 text-xs">
            Same paths and errors. Python reads <span className="mono">RESEND_API_URL</span>.
          </div>
          <div className="mt-2.5">
            <Callout>
              <b>Not there yet:</b> webhooks, batch and templates arrive in M4. Calls to them return{' '}
              <span className="mono">501 not_implemented</span> and show up in Logs.
            </Callout>
          </div>
        </Card>

        <Card className="w">
          <header>
            <h2>What it costs</h2>
            {projects.data && counts.data && (
              <span className="muted">
                {`${projects.data.length} projects, ${fmtCompact(counts.data.emails30d)} emails/mo`}
              </span>
            )}
          </header>
          <table className="mini-t">
            <tbody>
              <tr>
                <td className="muted">Resend</td>
                <td className="num">
                  <b>$20</b>/mo
                </td>
              </tr>
              <tr>
                <td className="muted">sendmcp on Workers Paid</td>
                <td className="num">
                  <b>$0</b> on top
                </td>
              </tr>
              <tr>
                <td className="muted text-[11px]" colSpan={2}>
                  Workers Paid $5 already covers your other Workers. 3,000 emails included, then
                  $0.35 per 1,000.
                </td>
              </tr>
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}
