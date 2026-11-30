import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { CopyButton } from '~/components/copy';
import { Page, PageHead } from '~/components/page';
import { CardSkeleton, FormError, Gate } from '~/components/states';
import { Badge, Button, Card, Switch } from '~/components/ui/primitives';
import { fmtBytes, fmtNum } from '~/lib/format';
import { useCreateAccessApp, useQuota, useSettings, useUpdateSettings } from '~/lib/queries';
import type { Settings } from '~/lib/types';
import { AlertsSection } from './alerts-section';
import { ProjectsSection } from './projects-section';

function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2.5">{title}</h2>
      {sub && <div className="muted -mt-1 mb-2.5">{sub}</div>}
      {children}
    </section>
  );
}

export function SettingsScreen() {
  const settings = useSettings();

  return (
    <>
      <PageHead title="Settings" />
      <Page className="flex max-w-[880px] flex-col gap-6 pt-3.5">
        <Gate q={settings} skeleton={<CardSkeleton />}>
          {(s) => <SettingsBody s={s} />}
        </Gate>
      </Page>
    </>
  );
}

function SettingsBody({ s }: { s: Settings }) {
  const quota = useQuota();
  const updateSettings = useUpdateSettings();
  const resync = useCreateAccessApp();

  return (
    <>
      <Section title="Installation">
        <Card className="set-rows">
          <div className="row">
            <div className="grow">
              <b>Worker URL</b>
              <div className="sub mono trunc">{s.workerUrl}</div>
            </div>
            <CopyButton text={s.workerUrl} />
          </div>
          <div className="row">
            <div className="grow">
              <b>
                Version <span className="muted">v{s.version}</span>
              </b>
              {s.latest && (
                <div className="sub">
                  v{s.latest.version} is out: {s.latest.note}
                </div>
              )}
            </div>
            {s.latest && <Badge tone="info">Update {s.latest.version}</Badge>}
          </div>
          <div className="row">
            <div className="grow">
              <b>Owner email</b>
              <div className="sub mono">{s.ownerEmail}</div>
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Cloudflare" sub="Read from your account, nothing leaves it.">
        <Card className="set-rows">
          <div className="row">
            <div className="grow">
              <b>Dashboard access</b>
              <div className="sub">
                Cloudflare Access · allows {s.ownerEmail} only. Re-sync after the owner email
                changes
              </div>
              {resync.isSuccess && <div className="sub">Synced with Cloudflare Access.</div>}
              {resync.error && (
                <div className="pt-2">
                  <FormError error={resync.error} />
                </div>
              )}
            </div>
            <Button size="sm" disabled={resync.isPending} onClick={() => resync.mutate()}>
              {resync.isPending ? 'Syncing…' : 'Re-sync'}
            </Button>
            <a
              className="btn sm"
              href="https://one.dash.cloudflare.com/"
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink />
              Open Access
            </a>
          </div>
          <div className="row">
            <div className="grow">
              <b>Cloudflare token</b>
              <div className="sub">
                {s.token.permissions.join(', ')} · {s.token.zones} zones
              </div>
            </div>
            <Badge tone={s.token.valid ? 'ok' : 'bad'}>{s.token.valid ? 'Valid' : 'Invalid'}</Badge>
          </div>
          <div className="row">
            <div className="grow">
              <b>Daily sending quota</b>
              <div className="sub">Set by Cloudflare, grows with reputation</div>
            </div>
            <span className="mono">
              {quota.data
                ? `${fmtNum(quota.data.sentToday)} of ${quota.data.dailyLimit === null ? '—' : fmtNum(quota.data.dailyLimit)}`
                : '—'}{' '}
              today
            </span>
          </div>
        </Card>
      </Section>

      <Section
        title="Projects"
        sub="Each project owns its domains, keys and stats. Pausing one stops only its sending."
      >
        <ProjectsSection />
      </Section>

      <Section
        title="Alerts"
        sub="Checked per project over its last 500 emails, once it has sent at least 100. Gmail starts filtering a sender at 0.3% complaints."
      >
        <AlertsSection alerts={s.alerts} />
      </Section>

      <Section title="Storage and logs">
        <Card className="set-rows">
          <div className="row">
            <div className="grow">
              <b>Log retention</b>
              <div className="sub">Request bodies in R2 are deleted after</div>
            </div>
            <select
              className="field"
              aria-label="Log retention"
              value={s.logRetentionDays}
              disabled={updateSettings.isPending}
              onChange={(e) =>
                updateSettings.mutate({
                  logRetentionDays: Number(e.target.value) as 7 | 30 | 90,
                })
              }
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
            </select>
          </div>
          <div className="row">
            <div className="grow">
              <b>Anonymous deploy ping</b>
              <div className="sub">Sends one anonymous ping on deploy so we can count installs</div>
            </div>
            <Switch
              aria-label="Anonymous deploy ping"
              checked={s.deployPing}
              disabled={updateSettings.isPending}
              onChange={(e) => updateSettings.mutate({ deployPing: e.target.checked })}
            />
          </div>
          <div className="row">
            <div className="grow">
              <b>Storage</b>
              <div className="sub">D1 for metadata, R2 for bodies and inbound messages</div>
            </div>
            <span className="mono">
              D1 {fmtBytes(s.storage.d1Bytes)} · R2 {fmtBytes(s.storage.r2Bytes)}
            </span>
          </div>
        </Card>
      </Section>
    </>
  );
}
