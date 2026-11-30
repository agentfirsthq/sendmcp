import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { json, newKey, withKey } from './helpers';

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('shop.dev', 'p1', 'verified', '')",
    ),
  ]);
});

const mail = (to: string) => ({ from: 'a@shop.dev', to, subject: 'Hi', text: 'x' });
const count = async () =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM emails').first<{ n: number }>())?.n;

describe('POST /emails/batch', () => {
  it('sends every email or none, and permissive mode sends the valid ones', async () => {
    const key = await newKey('test');
    const before = await count();
    const strict = await withKey(
      key,
      '/emails/batch',
      json('POST', [mail('b@example.com'), mail('not-an-address')]),
    );
    expect(strict.status).toBe(422);
    expect(((await strict.json()) as { message: string }).message).toMatch(/^emails\[1\]: /);
    expect(await count()).toBe(before);

    const ok = await withKey(
      key,
      '/emails/batch',
      json('POST', [mail('b@example.com'), mail('c@example.com')]),
    );
    const { data } = (await ok.json()) as { data: { id: string }[] };
    expect(data).toHaveLength(2);

    const loose = await withKey(key, '/emails/batch', {
      ...json('POST', [mail('d@example.com'), { ...mail('e@example.com'), attachments: [] }]),
      headers: { 'content-type': 'application/json', 'x-batch-validation': 'permissive' },
    });
    const body = (await loose.json()) as { data: unknown[]; errors: { index: number }[] };
    expect(body.data).toHaveLength(1);
    expect(body.errors.map((e) => e.index)).toEqual([1]);
  });
});

describe('templates', () => {
  it('sends only once published, fills variables, and follows Resend CRUD', async () => {
    const full = await newKey('full');
    const created = await withKey(
      full,
      '/templates',
      json('POST', {
        name: 'welcome',
        alias: 'welcome',
        from: 'Shop <hi@shop.dev>',
        subject: 'Hi {{{NAME}}}',
        html: '<p>Hi {{{NAME}}}, you have {{{CREDITS}}} credits</p>',
        variables: [
          { key: 'NAME', type: 'string' },
          { key: 'CREDITS', type: 'number', fallback_value: 5 },
        ],
      }),
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const send = (variables: object) =>
      withKey(
        full,
        '/emails',
        json('POST', { to: 'b@example.com', template: { id: 'welcome', variables } }),
      );

    expect((await send({ NAME: 'Ann' })).status).toBe(422); // a draft does not send
    const published = await withKey(full, `/templates/${id}/publish`, json('POST', {}));
    expect(await published.json()).toEqual({ object: 'template', id });

    expect(((await (await send({})).json()) as { message: string }).message).toContain('NAME');
    const sent = (await (await send({ NAME: 'Ann' })).json()) as { id: string };
    const email = (await (await withKey(full, `/emails/${sent.id}`)).json()) as {
      from: string;
      subject: string;
      html: string;
    };
    expect(email).toMatchObject({
      from: 'Shop <hi@shop.dev>',
      subject: 'Hi Ann',
      html: '<p>Hi Ann, you have 5 credits</p>',
    });

    await withKey(full, `/templates/${id}`, json('PATCH', { html: '<p>v2 {{{NAME}}}</p>' }));
    const got = (await (await withKey(full, '/templates/welcome')).json()) as Record<
      string,
      unknown
    >;
    expect(got).toMatchObject({
      object: 'template',
      status: 'published',
      has_unpublished_versions: true,
    });

    const list = (await (await withKey(full, '/templates')).json()) as { data: { id: string }[] };
    expect(list.data.map((t) => t.id)).toContain(id);
    const del = await withKey(full, `/templates/${id}`, { method: 'DELETE' });
    expect(await del.json()).toEqual({ object: 'template', id, deleted: true });
  });
});
