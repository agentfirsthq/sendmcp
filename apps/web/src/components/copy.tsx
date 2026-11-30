import { Bot, Check, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '~/components/ui/primitives';
import { useCopy } from '~/lib/use-copy';

type Props = { text: string; children?: ReactNode; variant?: 'default' | 'primary' | 'ghost' };

/** Copies `text`; the label turns into "Copied" for a moment. */
export function CopyButton({ text, children = 'Copy', variant }: Props) {
  const { copied, copy } = useCopy();
  return (
    <Button size="sm" variant={variant} onClick={() => copy(text)}>
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : children}
    </Button>
  );
}

/** "Copy for agent": a ready prompt the owner pastes into their coding agent. */
export function CopyForAgent({ prompt, variant }: { prompt: string; variant?: Props['variant'] }) {
  const { copied, copy } = useCopy();
  return (
    <Button size="sm" variant={variant} onClick={() => copy(prompt)}>
      {copied ? <Check /> : <Bot />}
      {copied ? 'Copied' : 'Copy for agent'}
    </Button>
  );
}
