// Inbound on a domain (E09-01): Email Routing on the subdomain in.<domain>, one literal rule per
// address pointing at this Worker. Subdomains take no catch-all, so every address is listed.
// The apex MX is never touched.
import { fail, now } from '../lib/app';
import { CfError, cf } from '../lib/cf';

const INBOUND_PREFIX = 'in';
/** Cloudflare caps a rule matcher value at 90 characters. */
const MATCHER_MAX = 90;
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

export interface InboundDomain {
  name: string;
  zone_id: string | null;
  inbound: string | null;
}

interface RoutingRule {
  id: string;
  matchers: { type: string; field?: string; value?: string }[];
  actions: { type: string; value?: string[] }[];
}

interface DnsRecord {
  type: string;
  content: string;
}

/**
 * The Worker the rules deliver to. A workers.dev host names the script; a custom domain falls
 * back to the name in wrangler.jsonc.
 */
export function scriptName(url: string) {
  const host = new URL(url).hostname;
  // note: a renamed Worker on a custom domain is missed; reading the script list would need Workers Scripts Read.
  return host.endsWith('.workers.dev') ? (host.split('.')[0] as string) : 'sendmcp';
}

const zoneOf = (d: InboundDomain) =>
  d.zone_id ?? fail(422, 'zone_not_found', `${d.name} has no Cloudflare zone stored: re-add it`);

async function rules(env: Env, zone: string) {
  const all: RoutingRule[] = [];
  for (let page = 1; ; page++) {
    const batch = await cf<RoutingRule[]>(
      env,
      `/zones/${zone}/email/routing/rules?per_page=50&page=${page}`,
    );
    all.push(...batch);
    if (batch.length < 50) return all;
  }
}

/** Refuses a subdomain that already receives mail somewhere else. */
async function assertFree(env: Env, zone: string, sub: string, script: string) {
  const mx = await cf<DnsRecord[]>(
    env,
    `/zones/${zone}/dns_records?type=MX&name=${encodeURIComponent(sub)}`,
  );
  const foreign = mx.find((r) => !/\.mx\.cloudflare\.net\.?$/i.test(r.content));
  if (foreign)
    fail(
      409,
      'inbound_conflict',
      `${sub} already receives mail at ${foreign.content}. Remove that MX record or pick another domain.`,
    );
  const elsewhere = (await rules(env, zone)).find(
    (r) =>
      r.matchers.some((m) => m.value?.toLowerCase().endsWith(`@${sub}`)) &&
      !r.actions.some((a) => a.type === 'worker' && a.value?.includes(script)),
  );
  if (elsewhere)
    fail(
      409,
      'inbound_conflict',
      `Email Routing already sends ${elsewhere.matchers[0]?.value} somewhere else. Remove that rule first.`,
    );
}

/** Validates `local` (or a full address on the subdomain) and returns the full address. */
export function inboundAddress(d: InboundDomain, local: unknown) {
  if (!d.inbound) fail(409, 'inbound_off', `Inbound is off for ${d.name}`);
  const raw = typeof local === 'string' ? local.trim().toLowerCase() : '';
  const name = raw.endsWith(`@${d.inbound}`) ? raw.slice(0, -d.inbound.length - 1) : raw;
  if (!LOCAL_PART.test(name))
    fail(422, 'validation_error', `${raw || 'address'} is not a valid local part`);
  const address = `${name}@${d.inbound}`;
  if (address.length > MATCHER_MAX)
    fail(422, 'validation_error', `Addresses are limited to ${MATCHER_MAX} characters`);
  return address;
}

/**
 * Creates the routing rule and the address row. Re-adding an address is a 409. A rule this Worker
 * already has for the address (left behind by a reset database) is adopted, since Cloudflare
 * refuses a duplicate.
 */
export async function addAddress(env: Env, d: InboundDomain, address: string, script: string) {
  const exists = await env.DB.prepare('SELECT 1 FROM inbound_addresses WHERE address = ?')
    .bind(address)
    .first();
  if (exists) fail(409, 'address_exists', `${address} already receives mail`);
  const zone = zoneOf(d);
  const rule =
    (await rules(env, zone)).find(
      (r) =>
        r.matchers.some((m) => m.value?.toLowerCase() === address) &&
        r.actions.some((a) => a.type === 'worker' && a.value?.includes(script)),
    ) ??
    (await cf<RoutingRule>(env, `/zones/${zone}/email/routing/rules`, 'POST', {
      name: `sendmcp ${address}`,
      enabled: true,
      matchers: [{ type: 'literal', field: 'to', value: address }],
      actions: [{ type: 'worker', value: [script] }],
    }));
  await env.DB.prepare(
    'INSERT INTO inbound_addresses (address, domain, rule_id, created_at) VALUES (?, ?, ?, ?)',
  )
    .bind(address, d.name, rule.id, now())
    .run();
}

/** Deletes the routing rule and the address row. A rule already gone is fine. */
export async function removeAddress(env: Env, d: InboundDomain, address: string) {
  const row = await env.DB.prepare(
    'SELECT rule_id FROM inbound_addresses WHERE address = ? AND domain = ?',
  )
    .bind(address, d.name)
    .first<{ rule_id: string | null }>();
  if (!row) fail(404, 'not_found', `${address} is not an inbound address of ${d.name}`);
  if (row.rule_id && d.zone_id)
    await cf(env, `/zones/${d.zone_id}/email/routing/rules/${row.rule_id}`, 'DELETE').catch((e) => {
      if (!(e instanceof CfError && e.status === 404)) throw e;
    });
  await env.DB.prepare('DELETE FROM inbound_addresses WHERE address = ?').bind(address).run();
}

/**
 * Turns inbound on: checks the subdomain is free, turns on Email Routing for it (MX and SPF on
 * in.<domain> only) and routes test@ to this Worker. Safe to repeat.
 */
export async function enableInbound(env: Env, d: InboundDomain, script: string) {
  const zone = zoneOf(d);
  const sub = `${INBOUND_PREFIX}.${d.name}`;
  await assertFree(env, zone, sub, script);
  await cf(env, `/zones/${zone}/email/routing/dns`, 'POST', { name: sub }).catch((e) => {
    if (!(e instanceof CfError && /already/i.test(e.message))) throw e;
  });
  const test = `test@${sub}`;
  const has = await env.DB.prepare('SELECT 1 FROM inbound_addresses WHERE address = ?')
    .bind(test)
    .first();
  if (!has) await addAddress(env, { ...d, inbound: sub }, test, script);
  // Marked on only once test@ routes, so a failed rule leaves inbound off rather than half on.
  await env.DB.prepare('UPDATE domains SET inbound = ? WHERE name = ?').bind(sub, d.name).run();
}

/**
 * Turns inbound off: removes every rule so mail to the subdomain bounces. Received messages stay.
 * The subdomain's MX records stay too, so turning it back on needs no DNS wait.
 */
export async function disableInbound(env: Env, d: InboundDomain) {
  const { results } = await env.DB.prepare('SELECT address FROM inbound_addresses WHERE domain = ?')
    .bind(d.name)
    .all<{ address: string }>();
  for (const { address } of results) await removeAddress(env, d, address);
  await env.DB.prepare('UPDATE domains SET inbound = NULL WHERE name = ?').bind(d.name).run();
}

export async function inboundAddresses(db: D1Database, domain: string) {
  const { results } = await db
    .prepare('SELECT address FROM inbound_addresses WHERE domain = ? ORDER BY created_at, address')
    .bind(domain)
    .all<{ address: string }>();
  return results.map((r) => r.address);
}
