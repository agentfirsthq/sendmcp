import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deliver } from '../src/emails/delivery';
import { asOwner, json, newKey, withKey } from './helpers';

const HTML =
  '<html><body><a href="https://shop.dev/a?x=1&amp;y=2">A</a> <a href=\'https://shop.dev/b\'>B</a></body></html>';

let full: string;

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('shop.dev', 'p1', 'verified', '')",
    ),
  ]);
  full = await newKey('full');
});

afterEach(() => vi.restoreAllMocks());

/** Sends one email through the API and the queue, returning its id and the html Cloudflare got. */
async function sendAndDeliver() {
  const res = await withKey(
    full,
    '/emails',
    json('POST', { from: 'hi@shop.dev', to: 'ann@example.com', subject: 'Hi', html: HTML }),
  );
  const { id } = (await res.json()) as { id: string };
  const spy = vi.spyOn(env.EMAIL, 'send').mockResolvedValue({ messageId: `m-${id}` });
  await deliver(env, id, false);
  return { id, html: (spy.mock.calls[0]?.[0] as { html?: string } | undefined)?.html };
}

const events = async (id: string) =>
  (
    await env.DB.prepare('SELECT type, detail FROM email_events WHERE email_id = ? ORDER BY at')
      .bind(id)
      .all<{ type: string; detail: string | null }>()
  ).results.filter((e) => e.type === 'opened' || e.type === 'clicked');

const track = (flags: object) =>
  asOwner('/api/domains/shop.dev', json('PATCH', flags)).then((r) => r.json());

describe('open and click tracking', () => {
  it('leaves the html alone while tracking is off', async () => {
    expect((await sendAndDeliver()).html).toBe(HTML);
  });

  it('rewrites links and adds the pixel once turned on, and records opens and clicks', async () => {
    const detail = (await track({ openTracking: true, clickTracking: true })) as {
      openTracking: boolean;
      daily: unknown[];
    };
    expect(detail.openTracking).toBe(true);
    expect(detail.daily).toHaveLength(30);

    const { id, html } = await sendAndDeliver();
    expect(html).toContain(`href="http://localhost/t/c/${id}/0"`);
    expect(html).toContain(`href='http://localhost/t/c/${id}/1'`);
    expect(html).toContain(`<img src="http://localhost/t/o/${id}"`);

    const pixel = await exports.default.fetch(`http://localhost/t/o/${id}`);
    expect(pixel.headers.get('content-type')).toBe('image/gif');

    const click = await exports.default.fetch(`http://localhost/t/c/${id}/0`, {
      redirect: 'manual',
    });
    expect(click.status).toBe(302);
    expect(click.headers.get('location')).toBe('https://shop.dev/a?x=1&y=2');
    expect((await exports.default.fetch(`http://localhost/t/c/${id}/9`)).status).toBe(404);

    expect(await events(id)).toEqual([
      { type: 'opened', detail: null },
      { type: 'clicked', detail: 'https://shop.dev/a?x=1&y=2' },
    ]);
  });
});
