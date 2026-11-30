import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import type { LogDetail, LogEntry, Page } from '../../web/src/lib/types';
import { asOwner, json, newKey, withKey } from './helpers';

const logs = async (qs = '') => (await (await asOwner(`/api/logs${qs}`)).json()) as Page<LogEntry>;

describe('request log', () => {
  it('logs public API calls with key and SDK, without the token a key create returns', async () => {
    const full = await newKey('full');
    const res = await withKey(full, '/api-keys', {
      ...json('POST', { name: 'ci' }),
      headers: { 'content-type': 'application/json', 'user-agent': 'resend-node:4.1.0' },
    });
    const { token } = (await res.json()) as { token: string };
    await withKey('re_wrong', '/emails');

    // Entries are written after the response.
    const page = await vi.waitFor(async () => {
      const p = await logs();
      expect(p.total).toBe(2);
      return p;
    });
    const created = page.items.find((e) => e.method === 'POST');
    expect(created).toMatchObject({
      path: '/api-keys',
      status: 201,
      source: 'resend-node 4.1',
      viaMcp: false,
      keyName: 'test full',
    });
    const detail = (await (await asOwner(`/api/logs/${created?.id}`)).json()) as LogDetail;
    expect(detail.requestBody).toContain('"ci"');
    expect(detail.responseBody).not.toContain(token);

    expect((await logs('?status=errors')).items.map((e) => e.status)).toEqual([403]);
    expect((await logs('?key=test%20full')).total).toBe(1);
  });

  it('drops entries past the retention setting', async () => {
    await env.DB.prepare(
      `INSERT INTO request_logs (id, method, path, status, source, via_mcp, key_name, request_body,
         response_body, duration_ms, created_at) VALUES ('old', 'GET', '/emails', 200, 'curl 8', 0,
         NULL, '', '', 1, '2000-01-01T00:00:00.000Z')`,
    ).run();
    await withKey('re_wrong', '/emails');
    await vi.waitFor(async () => {
      expect((await logs('?q=old')).total).toBe(0);
    });
  });
});
