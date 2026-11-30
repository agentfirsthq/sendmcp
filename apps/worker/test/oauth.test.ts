import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { s256 } from '../src/auth/signin';
import { asOwner, json } from './helpers';

const BASE = 'http://localhost';
const REDIRECT = 'http://127.0.0.1:7777/callback';
const VERIFIER = 'v'.repeat(50);

const register = async () => {
  const res = await exports.default.fetch(
    `${BASE}/oauth/register`,
    json('POST', { client_name: 'Claude Code', redirect_uris: [REDIRECT] }),
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
};

const query = async (clientId: string, verifier = VERIFIER) =>
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    code_challenge: await s256(verifier),
    code_challenge_method: 'S256',
    state: 'st',
  });

/** Posts the consent form the way /app/consent does; returns the redirect back to the client. */
const decide = async (qs: URLSearchParams, fields: Record<string, string | string[]>) => {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) form.append(k, x);
  const res = await asOwner(`/oauth/authorize?${qs}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  expect(res.status).toBe(302);
  return new URL(res.headers.get('location') ?? '');
};

const token = (fields: Record<string, string>) =>
  exports.default.fetch(`${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });

type Tokens = { access_token: string; refresh_token: string; scope: string };

/** Register, approve and redeem the code: an agent's access token. */
async function connect(fields: Record<string, string | string[]> = { all_projects: 'on' }) {
  const clientId = await register();
  const back = await decide(await query(clientId), { decision: 'approve', ...fields });
  const res = await token({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code') ?? '',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
  });
  expect(res.status).toBe(200);
  return { clientId, ...((await res.json()) as Tokens) };
}

let rpcId = 0;
/** One MCP tools/call over Streamable HTTP; returns the tool's JSON result. */
async function tool(access: string, name: string, args: object = {}) {
  const res = await exports.default.fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${access}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  type Result = { status: number; isError?: boolean; data?: unknown; error?: unknown };
  if (res.status !== 200) return { status: res.status } as Result;
  const raw = await res.text();
  const msg = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? raw) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return {
    status: 200,
    isError: Boolean(msg.result.isError),
    ...(JSON.parse(msg.result.content[0]?.text ?? '{}') as { data?: unknown; error?: unknown }),
  } as Result;
}

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'shop', '')"),
    env.DB.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p2', 'blog', '')"),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('shop.dev', 'p1', 'verified', '')",
    ),
    env.DB.prepare(
      "INSERT INTO domains (name, project_id, status, created_at) VALUES ('blog.dev', 'p2', 'verified', '')",
    ),
  ]);
});

describe('discovery and registration', () => {
  it('refuses plain-http redirect URIs outside loopback', async () => {
    const res = await exports.default.fetch(
      `${BASE}/oauth/register`,
      json('POST', { redirect_uris: ['http://evil.example/cb'] }),
    );
    expect(res.status).toBe(400);
  });
});

describe('authorization', () => {
  it('sends the owner to the consent page, which lists the client and projects', async () => {
    const qs = await query(await register());
    const res = await asOwner(`/oauth/authorize?${qs}`, { redirect: 'manual' });
    expect(res.headers.get('location')).toBe(`/app/consent?${qs}`);
    const consent = await (await asOwner(`/api/consent?${qs}`)).json();
    expect(consent).toEqual({
      client: 'Claude Code',
      redirectHost: '127.0.0.1:7777',
      projects: [
        { id: 'p2', name: 'blog' },
        { id: 'p1', name: 'shop' },
      ],
    });
  });

  it('shows an unregistered redirect to the owner instead of following it', async () => {
    const qs = await query(await register());
    qs.set('redirect_uri', 'https://evil.example/cb');
    const res = await asOwner(`/oauth/authorize?${qs}`, { redirect: 'manual' });
    expect(res.status).toBe(400);
  });

  it('refuses a cross-site approval', async () => {
    const qs = await query(await register());
    const res = await asOwner(`/oauth/authorize?${qs}`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'decision=approve&all_projects=on',
    });
    expect(res.status).toBe(403);
  });

  it('refuses a code with the wrong PKCE verifier, and a code used twice', async () => {
    const clientId = await register();
    const back = await decide(await query(clientId), { decision: 'approve', all_projects: 'on' });
    const redeem = (verifier: string) =>
      token({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code') ?? '',
        client_id: clientId,
        code_verifier: verifier,
      });
    expect((await redeem('w'.repeat(50))).status).toBe(400);
    expect((await redeem(VERIFIER)).status).toBe(200);
    expect((await redeem(VERIFIER)).status).toBe(400);
  });
});

describe('MCP tools', () => {
  it('runs tools, logs the calls and stops at once when the owner revokes the agent', async () => {
    const access = (await connect()).access_token;
    const projects = await tool(access, 'projects_list');
    expect((projects.data as { name: string }[]).map((p) => p.name)).toEqual(['blog', 'shop']);

    const agents = (await (await asOwner('/api/agents')).json()) as { id: string; calls: number }[];
    const agent = agents.find((a) => a.calls === 1);
    expect(agent).toBeDefined();
    const calls = (await (await asOwner('/api/agents/calls')).json()) as { tool: string }[];
    expect(calls[0]?.tool).toBe('projects_list');

    expect((await asOwner(`/api/agents/${agent?.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await tool(access, 'projects_list')).status).toBe(401);
  });

  it('rotates refresh tokens', async () => {
    const t = await connect();
    const refresh = (rt: string) =>
      token({ grant_type: 'refresh_token', refresh_token: rt, client_id: t.clientId });
    expect((await refresh(t.refresh_token)).status).toBe(200);
    expect((await refresh(t.refresh_token)).status).toBe(400);
  });

  it('keeps read-only agents from changing anything', async () => {
    const { access_token } = await connect({ scope: 'read', all_projects: 'on' });
    const res = await tool(access_token, 'project_update', { id: 'p1', paused: true });
    expect(res.isError).toBe(true);
    expect(res.error).toMatchObject({ name: 'read_only_agent' });
  });

  it('limits an agent to the projects the owner picked', async () => {
    const { access_token } = await connect({ project: 'p1' });
    const domains = await tool(access_token, 'domains_list');
    expect((domains.data as { name: string }[]).map((d) => d.name)).toEqual(['shop.dev']);
    expect((await tool(access_token, 'domain_get', { name: 'blog.dev' })).error).toMatchObject({
      name: 'not_found',
    });
    const send = await tool(access_token, 'emails_send', {
      from: 'a@blog.dev',
      to: 'ann@example.com',
      subject: 'Hi',
      text: 'Hi',
    });
    expect(send.isError).toBe(true);
    const ok = await tool(access_token, 'emails_send', {
      from: 'a@shop.dev',
      to: 'ann@example.com',
      subject: 'Hi',
      text: 'Hi',
    });
    expect(ok.data).toMatchObject({ id: expect.any(String) });
  });
});
