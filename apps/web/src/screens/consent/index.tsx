import { Eye, Send } from 'lucide-react';
import { useState } from 'react';
import { Logo, Steps } from '~/components/brand';
import { CardSkeleton, Gate } from '~/components/states';
import { Av } from '~/components/ui/primitives';
import { useConsent } from '~/lib/queries';

const SCOPES = [
  {
    value: 'full',
    icon: Send,
    label: 'Full access',
    hint: 'Send email, manage keys and pause projects',
  },
  {
    value: 'read',
    icon: Eye,
    label: 'Read only',
    hint: 'Projects, domains, emails and quota; no changes',
  },
] as const;

export function ConsentScreen() {
  const consent = useConsent();
  const [all, setAll] = useState(true);

  return (
    <div className="connect">
      <div className="box narrow">
        <Logo />
        <Steps current={3} />

        <Gate q={consent} skeleton={<CardSkeleton />}>
          {(data) => (
            <>
              <div>
                <h1 className="flex items-center gap-2">
                  <Av who={data.client} size={32} />
                  {data.client} wants to use sendmcp
                </h1>
                <div className="lede">
                  Redirects to <span className="mono">{data.redirectHost}</span>
                </div>
              </div>

              <form
                method="post"
                action={`/oauth/authorize${location.search}`}
                className="flex flex-col gap-4"
              >
                <div className="fld">
                  Access
                  <div className="card scope">
                    {SCOPES.map((s) => (
                      <div key={s.value}>
                        <input
                          id={`scope-${s.value}`}
                          type="radio"
                          name="scope"
                          value={s.value}
                          defaultChecked={s.value === 'full'}
                        />
                        <s.icon className="muted" />
                        <label htmlFor={`scope-${s.value}`} className="grow">
                          <div>{s.label}</div>
                          <div className="sub">{s.hint}</div>
                        </label>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="fld">
                  Projects
                  <div className="card scope">
                    <div>
                      <input
                        id="all-projects"
                        type="checkbox"
                        name="all_projects"
                        checked={all}
                        onChange={(e) => setAll(e.target.checked)}
                      />
                      <label htmlFor="all-projects" className="grow">
                        <div>All projects</div>
                        <div className="sub">Including projects you add later</div>
                      </label>
                    </div>
                    {data.projects.map((p) => (
                      <div key={p.id}>
                        <input
                          id={`project-${p.id}`}
                          type="checkbox"
                          name="project"
                          value={p.id}
                          disabled={all}
                        />
                        <label htmlFor={`project-${p.id}`} className="grow mono">
                          {p.name}
                        </label>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="foot">
                  <span className="muted">Revoke any time in Agents</span>
                  <span className="flex-1" />
                  <button className="btn" type="submit" name="decision" value="deny" formNoValidate>
                    Deny
                  </button>
                  <button className="btn primary" type="submit" name="decision" value="approve">
                    Approve
                  </button>
                </div>
              </form>

              <div className="note">
                sendmcp is open source, by{' '}
                <a href="https://github.com/agentfirsthq">agentfirsthq</a>.
              </div>
            </>
          )}
        </Gate>
      </div>
    </div>
  );
}
