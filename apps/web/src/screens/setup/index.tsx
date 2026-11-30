import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, CircleAlert, CircleCheck, RefreshCw } from 'lucide-react';
import { Logo, Steps } from '~/components/brand';
import { CardSkeleton, Gate } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { useSetupChecks } from '~/lib/queries';

export function SetupScreen() {
  const navigate = useNavigate();
  const checks = useSetupChecks();
  const list = checks.data ?? [];
  const failing = list.filter((c) => !c.ok).length;
  const allOk = list.length > 0 && failing === 0;

  return (
    <div className="connect">
      <div className="box">
        <Logo />
        <Steps current={2} />
        <div>
          <h1>Cloudflare checks</h1>
          <div className="lede">
            Read with the access you granted Cloudflare sign-in. Nothing is changed here.
          </div>
        </div>

        <Gate q={checks} skeleton={<CardSkeleton />}>
          {(list) => (
            <div className="card scope">
              {list.map((c) => (
                <div key={c.id}>
                  {c.ok ? <CircleCheck className="ok-i" /> : <CircleAlert className="bad-i" />}
                  <div className="grow">
                    {c.label}
                    <div className="sub">{c.detail}</div>
                  </div>
                  {!c.ok && c.fixUrl && (
                    <a className="btn sm" href={c.fixUrl} target="_blank" rel="noreferrer">
                      Fix
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </Gate>

        <div className="note">
          Fix opens the place to change it. A missing permission means signing in with Cloudflare
          again and granting it.
        </div>

        <div className="foot">
          <span className="muted">
            {failing === 0
              ? 'All checks pass'
              : `${failing} ${failing === 1 ? 'check needs' : 'checks need'} you`}
          </span>
          <span className="flex-1" />
          <Button onClick={() => void checks.refetch()}>
            <RefreshCw />
            Re-check
          </Button>
          <Button
            variant="primary"
            disabled={!allOk}
            onClick={() => void navigate({ to: '/start' })}
          >
            Continue
            <ArrowRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
