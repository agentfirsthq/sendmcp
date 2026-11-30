import { cn } from '~/lib/utils';

export const Logo = ({ className }: { className?: string }) => (
  <div className={cn('ws', className)}>
    <img className="logo-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
    <span className="word">
      send<b className="rd">.</b>
      <span className="gy">mcp</span>
    </span>
  </div>
);

const ONBOARDING = ['Cloudflare Access', 'Cloudflare checks', 'Connect agent'];

/** Progress through numbered steps. `current` is 1-based; steps before it show as done. */
export function Steps({ current, names = ONBOARDING }: { current: number; names?: string[] }) {
  return (
    <div className="steps">
      {names.map((n, i) => (
        <span key={n} className={cn(i + 1 < current && 'done', i + 1 === current && 'on')}>
          <b>{i + 1 < current ? '✓' : i + 1}</b>
          {n}
        </span>
      ))}
    </div>
  );
}
