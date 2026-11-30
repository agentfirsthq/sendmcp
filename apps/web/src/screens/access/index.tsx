import { CircleCheck, CircleX, Loader, UserRoundCheck } from 'lucide-react';
import { Logo, Steps } from '~/components/brand';
import { Callout } from '~/components/details';
import { CardSkeleton, errorText, Gate } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { useAccess, useCreateAccessApp } from '~/lib/queries';

/** Served by the Worker outside /app, so it is not a SPA route. */
const SIGN_IN = '/oauth/cloudflare/start';

export function AccessScreen() {
  const access = useAccess();
  const createApp = useCreateAccessApp();
  // The sign-in callback comes back here with ?error= when something on the way failed.
  const signInError = new URLSearchParams(window.location.search).get('error');
  const signedIn = access.data?.signedIn ?? false;

  const retry = async () => {
    try {
      await createApp.mutateAsync();
      // A full page load, so Cloudflare Access signs the owner in before /app/setup.
      window.location.assign(`${import.meta.env.BASE_URL}setup`);
    } catch {
      // The mutation error is rendered below.
    }
  };

  const error = createApp.error
    ? errorText(createApp.error, 'Could not create the Access application.')
    : signInError;

  return (
    <div className="connect">
      <div className="box narrow">
        <Logo />
        <Steps current={1} />
        <div>
          <h1>Sign in with Cloudflare</h1>
          <div className="lede">
            Use the Cloudflare account this Worker runs in. sendmcp makes you the owner and puts the
            dashboard behind Cloudflare Access. No passwords, no API tokens to paste.
          </div>
        </div>

        <Gate q={access} skeleton={<CardSkeleton />}>
          {(data) => (
            <div className="card scope">
              <div>
                {data.signedIn ? (
                  <CircleCheck className="ok-i" />
                ) : (
                  <UserRoundCheck className="muted" />
                )}
                <div className="grow">
                  Owner
                  <div className="sub">
                    {data.ownerEmail ? (
                      <span className="mono">{data.ownerEmail}</span>
                    ) : (
                      'Whoever signs in with the account that runs this Worker'
                    )}
                  </div>
                </div>
              </div>
              <div>
                {data.teamDomain ? (
                  <CircleCheck className="ok-i" />
                ) : data.signedIn ? (
                  <CircleX className="bad-i" />
                ) : (
                  <Loader className="muted" />
                )}
                <div className="grow">
                  Zero Trust team
                  {data.teamDomain ? (
                    <div className="sub mono">{data.teamDomain}</div>
                  ) : (
                    <div className="sub">
                      Access needs one, the free plan is enough.{' '}
                      <a href="https://one.dash.cloudflare.com/" target="_blank" rel="noreferrer">
                        Create it
                      </a>
                    </div>
                  )}
                </div>
              </div>
              <div>
                {data.appCreated ? <CircleCheck className="ok-i" /> : <Loader className="muted" />}
                <div className="grow">
                  Access application
                  <div className="sub">
                    Dashboard and consent page of <span className="mono">{data.workerHost}</span>.
                    API and <span className="mono">/mcp</span> stay outside, keys and OAuth guard
                    them
                  </div>
                </div>
              </div>
            </div>
          )}
        </Gate>

        {access.data && !access.data.signInReady && (
          <Callout tone="bad">
            Cloudflare sign-in is off. Create an OAuth client in your Cloudflare account (Manage
            Account → OAuth clients) and put its ID in{' '}
            <span className="mono">CF_OAUTH_CLIENT_ID</span> in{' '}
            <span className="mono">wrangler.jsonc</span>.{' '}
            <a
              href="https://github.com/agentfirsthq/sendmcp#deploy"
              target="_blank"
              rel="noreferrer"
            >
              How
            </a>
          </Callout>
        )}
        {error && <Callout tone="bad">{error}</Callout>}

        {signedIn ? (
          <Button
            variant="primary"
            className="gbtn"
            disabled={createApp.isPending}
            onClick={() => void retry()}
          >
            Protect the dashboard
          </Button>
        ) : (
          <a
            className="btn primary gbtn"
            href={SIGN_IN}
            aria-disabled={!access.data?.signInReady}
            onClick={(e) => !access.data?.signInReady && e.preventDefault()}
          >
            Sign in with Cloudflare
          </a>
        )}
        <div className="note">
          Cloudflare asks which account to use and shows what sendmcp may do. Revoke it any time in
          your profile → OAuth authorizations.
        </div>
      </div>
    </div>
  );
}
