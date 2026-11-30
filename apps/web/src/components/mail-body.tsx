import { useState } from 'react';
import { Code, Tabs } from '~/components/ui/primitives';

type View = 'preview' | 'text' | 'html';
const VIEWS = [
  { value: 'preview', label: 'Preview' },
  { value: 'text', label: 'Plain text' },
  { value: 'html', label: 'HTML' },
] as const;

/**
 * Message body with Preview / Plain text / HTML tabs.
 * Email HTML is untrusted: the preview is an iframe with an empty sandbox (no scripts, no forms,
 * no same-origin), and a CSP that blocks remote loads so opening a message never pings a tracker.
 */
export function MailBody({ html, text }: { html: string; text: string }) {
  const [view, setView] = useState<View>(html ? 'preview' : 'text');
  const doc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">${html}`;
  return (
    <div className="flex flex-col gap-2.5">
      <Tabs value={view} items={html ? VIEWS : VIEWS.slice(1, 2)} onChange={setView} />
      {view === 'preview' ? (
        <iframe
          className="mailpv h-80 w-full bg-white"
          sandbox=""
          srcDoc={doc}
          title="Message preview"
        />
      ) : (
        <Code className="max-h-80 overflow-auto whitespace-pre-wrap">
          {view === 'html' ? html : text}
        </Code>
      )}
    </div>
  );
}
