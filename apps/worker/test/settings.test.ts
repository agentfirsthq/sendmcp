import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALERTS } from '../src/api/setup';
import { asOwner, json } from './helpers';

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM config WHERE key = 'alert_thresholds'").run();
});

afterEach(() => vi.restoreAllMocks());

describe('alert thresholds', () => {
  it.each([
    [{ bounceWarn: 0 }, 'percent above 0'],
    [{ bounceWarn: 6 }, 'below the pause level'],
  ])('rejects %j', async (alerts, message) => {
    const res = await asOwner('/api/settings', json('PATCH', { alerts }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message).toContain(message);
  });

  it('checks a partial patch against the stored levels, not the defaults', async () => {
    await env.DB.prepare("INSERT INTO config (key, value) VALUES ('alert_thresholds', ?)")
      .bind(JSON.stringify({ ...DEFAULT_ALERTS, bouncePause: 10 }))
      .run();
    // The reply reloads settings, which probes Cloudflare and GitHub: answer them all with 503.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }));
    // 6 is above the default pause (5) but below the stored one (10).
    const res = await asOwner('/api/settings', json('PATCH', { alerts: { bounceWarn: 6 } }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { alerts: unknown }).alerts).toEqual({
      ...DEFAULT_ALERTS,
      bounceWarn: 6,
      bouncePause: 10,
    });
  });
});
