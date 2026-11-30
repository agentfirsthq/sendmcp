import { Hono } from 'hono';
import { dashboardDomains } from './api/domains';
import { dashboardKeys, publicKeys, requireKey } from './api/keys';
import { dashboardLogs, logRequests } from './api/logs';
import { dashboardOverview } from './api/overview';
import { dashboardProjects, publicProjects } from './api/projects';
import { publicDomains } from './api/public-domains';
import { setupRoutes, versionRoute } from './api/setup';
import { dashboardSuppressions } from './api/suppressions';
import { accessRoutes, requireOwner, serveApp } from './auth/access';
import { dashboardAgents, oauthAuthorize, oauthPublic } from './auth/oauth';
import { signinRoutes } from './auth/signin';
import { applySendingEvent, deliver, type SendingEvent } from './emails/delivery';
import { dashboardEmails, publicEmails } from './emails/routes';
import { releaseDue } from './emails/schedule';
import type { SendMessage } from './emails/send';
import { trackingRoutes } from './emails/tracking';
import { receiveEmail } from './inbound/receive';
import { dashboardInbound } from './inbound/routes';
import { type AppEnv, type Ctx, errorBody, fail, HttpError } from './lib/app';
import { CfError } from './lib/cf';
import { mcpHandler } from './mcp/server';
import { dashboardTemplates, publicTemplates } from './templates/routes';
import { deliverWebhook, type WebhookMessage } from './webhooks/emit';
import { dashboardWebhooks, publicWebhooks } from './webhooks/routes';

const onError = (err: Error, c: Ctx) => {
  if (err instanceof HttpError)
    return c.json(errorBody(err.status, err.name, err.message), err.status);
  if (err instanceof CfError) {
    console.error('cloudflare api', err.status, err.message);
    return c.json(errorBody(502, 'cloudflare_api_error', err.message), 502);
  }
  console.error(err);
  return c.json(errorBody(500, 'internal_server_error', 'Unexpected error'), 500);
};

/** The owner's API without the Access check. MCP tools call it in-process for their agent. */
const dashboard = new Hono<AppEnv>()
  .route('/keys', dashboardKeys)
  .route('/projects', dashboardProjects)
  .route('/emails', dashboardEmails)
  .route('/inbound', dashboardInbound)
  .route('/logs', dashboardLogs)
  .route('/webhooks', dashboardWebhooks)
  .route('/templates', dashboardTemplates)
  .route('/', setupRoutes)
  .route('/', dashboardAgents)
  .route('/suppressions', dashboardSuppressions)
  .route('/', dashboardDomains)
  .route('/', dashboardOverview)
  .onError(onError);

/** Dashboard API, called by the SPA. /api/access works before Access exists; the rest needs the owner. */
const api = new Hono<AppEnv>().route('/', accessRoutes).use(requireOwner).route('/', dashboard);

export const app = new Hono<AppEnv>()
  .get('/', (c) => c.redirect('/app/'))
  // A private dashboard and API: nothing here belongs in search results.
  .get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))
  .get('/favicon.ico', (c) => c.env.ASSETS.fetch(new URL('/app/favicon.ico', c.req.url)))
  .get('/app', (c) => c.redirect('/app/'))
  .all('/app/*', serveApp)
  .route('/api', api)
  // Outside Access: the owner signs in here before Access exists.
  .route('/oauth/cloudflare', signinRoutes)
  // MCP over OAuth 2.1: discovery, registration and tokens are public; /oauth/authorize is the owner's.
  .route('/', oauthPublic)
  .route('/oauth/authorize', oauthAuthorize)
  .all('/mcp', mcpHandler(dashboard))
  // Open pixel and tracked links: public, opened from recipients' mail clients.
  .route('/t', trackingRoutes)
  .route('/', versionRoute);

// Resend's marketing endpoints, which sendmcp leaves out (E04-04).
const NOT_PLANNED = ['/broadcasts', '/audiences', '/contacts'];

/** Public, Resend-compatible API guarded by API keys. Every call lands in the request log. */
const publicApi = new Hono<AppEnv>();
// Per path: a bare use() would also run on every other route once mounted at the root.
for (const path of [
  '/api-keys',
  '/projects',
  '/domains',
  '/emails',
  '/webhooks',
  '/templates',
  ...NOT_PLANNED,
])
  publicApi.use(`${path}/*`, logRequests);
publicApi
  .route('/api-keys', publicKeys)
  .route('/projects', publicProjects)
  .route('/domains', publicDomains(dashboard))
  .route('/emails', publicEmails)
  .route('/webhooks', publicWebhooks)
  .route('/templates', publicTemplates);

for (const path of NOT_PLANNED) {
  const stub = (): never =>
    fail(501, 'not_implemented', `${path} is not planned: sendmcp sends product email only.`);
  // Authenticated like every Resend route, so a stray call is logged with its key.
  publicApi.all(path, requireKey('sending'), stub).all(`${path}/*`, requireKey('sending'), stub);
}

publicApi.onError(onError);
app.route('/', publicApi);

app.notFound((c) => c.json(errorBody(404, 'not_found', 'Route not found'), 404));

app.onError(onError);

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<SendMessage | SendingEvent | WebhookMessage>, env) {
    for (const msg of batch.messages) {
      const body = msg.body;
      // Delivery events from the domains' Email Sending event subscriptions.
      if ('type' in body && body.type?.startsWith('cf.email.sending.')) {
        await applySendingEvent(env, body);
        msg.ack();
        continue;
      }
      if ('kind' in body && body.kind === 'webhook') {
        const delay = await deliverWebhook(env, body.id, msg.attempts);
        if (delay === null) msg.ack();
        else msg.retry({ delaySeconds: delay });
        continue;
      }
      // Unknown kinds are acked so a stray message never retries forever.
      if (!('kind' in body) || body.kind !== 'send') {
        console.warn('queue: dropped unknown message', JSON.stringify(body).slice(0, 500));
        msg.ack();
        continue;
      }
      // max_retries is 5 in wrangler.jsonc: attempt 6 is the last.
      const outcome = await deliver(env, body.id, msg.attempts > 5);
      if (outcome === 'retry') msg.retry({ delaySeconds: 30 * msg.attempts });
      else msg.ack();
    }
  },
  // Every minute (triggers.crons in wrangler.jsonc): queue scheduled emails that are due.
  async scheduled(_event, env) {
    await releaseDue(env);
  },
  // Email Routing rules for inbound addresses point here (E09).
  async email(message, env) {
    await receiveEmail(message, env);
  },
} satisfies ExportedHandler<Env, SendMessage | SendingEvent | WebhookMessage>;
