// Opt-in open and click tracking. The stored email stays as sent by the caller; the
// tracked copy is built when the email is handed to Cloudflare, and the click route finds the
// original link again by its position in the stored html, so no redirect target travels in the URL.
import { Hono } from 'hono';
import { type AppEnv, now } from '../lib/app';
import { getConfig } from '../lib/config';
import { emitEmail } from '../webhooks/emit';
import type { Payload } from './send';
import { addEvent, getEmailRow } from './store';

const LINK = /(href\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi;

/** Every http(s) link in the html, in order. */
const links = (html: string) => [...html.matchAll(LINK)].map((m) => m[3] as string);

/** The html with links sent through /t/c and a pixel at /t/o, as the flags ask. */
function addTracking(
  html: string,
  id: string,
  origin: string,
  flags: { open: boolean; click: boolean },
) {
  let i = 0;
  let out = flags.click
    ? html.replace(LINK, (_, attr, q) => `${attr}${q}${origin}/t/c/${id}/${i++}${q}`)
    : html;
  if (flags.open) {
    const pixel = `<img src="${origin}/t/o/${id}" width="1" height="1" alt="" style="display:none">`;
    out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, `${pixel}</body>`) : out + pixel;
  }
  return out;
}

/** The html to send for one email: tracked when its domain asks for it and an origin is saved. */
export async function trackedHtml(env: Env, id: string, domain: string, html: string) {
  const d = await env.DB.prepare('SELECT open_tracking, click_tracking FROM domains WHERE name = ?')
    .bind(domain)
    .first<{ open_tracking: number; click_tracking: number }>();
  if (!d?.open_tracking && !d?.click_tracking) return html;
  const origin = (await getConfig(env.DB)).tracking_origin;
  if (!origin) return html;
  return addTracking(html, id, origin, {
    open: d.open_tracking === 1,
    click: d.click_tracking === 1,
  });
}

// A transparent 1×1 GIF.
const PIXEL = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (c) => c.charCodeAt(0),
);

/** Public: the pixel and the link redirects. Unknown emails get the pixel or a 404, nothing else. */
export const trackingRoutes = new Hono<AppEnv>()
  .get('/o/:id', async (c) => {
    const row = await getEmailRow(c.env.DB, c.req.param('id'));
    if (row) {
      await addEvent(c.env.DB, row.id, 'opened').run();
      await emitEmail(c.env, 'email.opened', row);
    }
    return c.body(PIXEL, 200, { 'content-type': 'image/gif', 'cache-control': 'no-store' });
  })
  .get('/c/:id/:n', async (c) => {
    const row = await getEmailRow(c.env.DB, c.req.param('id'));
    const blob = row && (await c.env.BLOBS.get(`emails/${row.id}.json`));
    const html = blob ? ((await blob.json()) as Payload).html : undefined;
    const link = html && links(html)[Number(c.req.param('n'))]?.replaceAll('&amp;', '&');
    if (!row || !link) return c.text('Link not found', 404);
    const at = now();
    await addEvent(c.env.DB, row.id, 'clicked', link, at).run();
    await emitEmail(c.env, 'email.clicked', row, {
      click: {
        ipAddress: c.req.header('cf-connecting-ip') ?? '',
        link,
        timestamp: at,
        userAgent: c.req.header('user-agent') ?? '',
      },
    });
    return c.redirect(link, 302);
  });
