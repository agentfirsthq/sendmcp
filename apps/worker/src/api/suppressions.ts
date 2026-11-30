// Suppressions live in Cloudflare Email Service; sendmcp keeps no copy.
import { Hono } from 'hono';
import type { Page, Suppression, SuppressionOrigin } from '../../../web/src/lib/types';
import { type AppEnv, body, fail } from '../lib/app';
import { accountId, cf } from '../lib/cf';

interface CfSuppression {
  id: string;
  email: string;
  reason: 'manual' | 'complaint' | 'hard_bounce' | 'soft_bounce' | 'policy';
  scope?: { type: 'account' | 'sending_domain'; value?: string };
  note?: string;
  created_at: string;
}

const ORIGIN: Record<CfSuppression['reason'], SuppressionOrigin> = {
  manual: 'manual',
  policy: 'manual',
  complaint: 'complaint',
  hard_bounce: 'bounce',
  soft_bounce: 'bounce',
};

const REASON: Record<CfSuppression['reason'], string> = {
  manual: 'Added manually',
  policy: 'Cloudflare sending policy',
  complaint: 'Spam complaint',
  hard_bounce: 'Hard bounce',
  soft_bounce: 'Soft bounce',
};

const toSuppression = (s: CfSuppression): Suppression => ({
  id: s.id,
  email: s.email,
  origin: ORIGIN[s.reason] ?? 'manual',
  reason: s.note || REASON[s.reason] || s.reason,
  project: '',
  domain: s.scope?.type === 'sending_domain' ? (s.scope.value ?? '') : '',
  addedAt: s.created_at,
});

const suppressionsPath = async (env: Env) =>
  `/accounts/${await accountId(env)}/email/sending/suppressions`;

/** Every suppression in the account. note: stops at 1000 rows; filter in the API once lists grow. */
export async function listSuppressions(env: Env): Promise<Suppression[]> {
  const path = await suppressionsPath(env);
  const all: Suppression[] = [];
  for (let page = 1; page <= 20; page++) {
    const rows = await cf<CfSuppression[]>(env, `${path}?per_page=50&page=${page}`);
    all.push(...rows.map(toSuppression));
    if (rows.length < 50) break;
  }
  return all;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Mounted at /api/suppressions, behind the owner check. */
export const dashboardSuppressions = new Hono<AppEnv>()
  .get('/', async (c) => {
    const origin = c.req.query('origin');
    const domain = c.req.query('domain');
    const items = (await listSuppressions(c.env)).filter(
      (s) => (!origin || s.origin === origin) && (!domain || s.domain === domain),
    );
    const page: Page<Suppression> = { items, total: items.length };
    return c.json(page);
  })
  .post('/', async (c) => {
    const raw = (await body<{ email: string }>(c)).email;
    const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) fail(422, 'validation_error', `${email || 'email'} is not an email`);
    const created = await cf<CfSuppression>(c.env, await suppressionsPath(c.env), 'POST', {
      email,
      reason: 'manual',
      scope: { type: 'account' },
    });
    return c.json(toSuppression(created), 201);
  })
  .delete('/:id', async (c) => {
    await cf(
      c.env,
      `${await suppressionsPath(c.env)}/${encodeURIComponent(c.req.param('id'))}`,
      'DELETE',
    );
    return c.body(null, 204);
  });
