import {
  createRootRoute,
  createRoute,
  createRouter,
  HeadContent,
  lazyRouteComponent,
  Navigate,
  Outlet,
} from '@tanstack/react-router';
import { Shell } from '~/components/shell';
import { Empty, Skeleton } from '~/components/states';
import { useCounts } from '~/lib/queries';
import {
  domainsSearch,
  emailsSearch,
  inboundSearch,
  keysSearch,
  logsSearch,
  suppressionsSearch,
  templatesSearch,
  webhooksSearch,
} from '~/lib/search';

// Code-based routes: each screen lives in src/screens/<name>/ and is loaded lazily.
// Screens read their params with getRouteApi('<route id>'), e.g. getRouteApi('/_shell/emails').

/** Tab title for a route: "Emails · sendmcp". */
const title = (name: string) => ({ head: () => ({ meta: [{ title: `${name} · sendmcp` }] }) });

const rootRoute = createRootRoute({
  head: () => ({ meta: [{ title: 'sendmcp' }] }),
  component: () => (
    <>
      <HeadContent />
      <Outlet />
    </>
  ),
  notFoundComponent: () => (
    <div className="page pt-10">
      <Empty title="Page not found">There is nothing at this address.</Empty>
    </div>
  ),
});

/** "/" opens Emails once anything was sent, otherwise the onboarding. */
function Home(): React.ReactNode {
  const { data } = useCounts();
  if (!data) return <Skeleton />;
  return <Navigate to={data.emails30d > 0 ? '/emails' : '/start'} replace />;
}

const shell = createRoute({ getParentRoute: () => rootRoute, id: '_shell', component: Shell });

const screen = (load: () => Promise<Record<string, unknown>>, name: string) =>
  lazyRouteComponent(load as () => Promise<Record<string, () => React.ReactNode>>, name);

// Each route is its own const: routes created inline inside addChildren([...]) collapse the
// registered route tree to `any`, and getRouteApi(...).useSearch() loses its types.
const home = createRoute({ getParentRoute: () => shell, path: '/', component: Home });
const startRoute = createRoute({
  ...title('Get started'),
  getParentRoute: () => shell,
  path: 'start',
  component: screen(() => import('~/screens/start'), 'StartScreen'),
});
const emailsRoute = createRoute({
  ...title('Emails'),
  getParentRoute: () => shell,
  path: 'emails',
  validateSearch: emailsSearch,
  component: screen(() => import('~/screens/emails'), 'EmailsScreen'),
});
const inboundRoute = createRoute({
  ...title('Inbound'),
  getParentRoute: () => shell,
  path: 'inbound',
  validateSearch: inboundSearch,
  component: screen(() => import('~/screens/inbound'), 'InboundScreen'),
});
const domainsRoute = createRoute({
  ...title('Domains'),
  getParentRoute: () => shell,
  path: 'domains',
  validateSearch: domainsSearch,
  component: screen(() => import('~/screens/domains'), 'DomainsScreen'),
});
const domainRoute = createRoute({
  head: ({ params }) => ({ meta: [{ title: `${params.name} · Domains · sendmcp` }] }),
  getParentRoute: () => shell,
  path: 'domains/$name',
  component: screen(() => import('~/screens/domain'), 'DomainScreen'),
});
const suppressionsRoute = createRoute({
  ...title('Suppressions'),
  getParentRoute: () => shell,
  path: 'suppressions',
  validateSearch: suppressionsSearch,
  component: screen(() => import('~/screens/suppressions'), 'SuppressionsScreen'),
});
const logsRoute = createRoute({
  ...title('Logs'),
  getParentRoute: () => shell,
  path: 'logs',
  validateSearch: logsSearch,
  component: screen(() => import('~/screens/logs'), 'LogsScreen'),
});
const keysRoute = createRoute({
  ...title('API keys'),
  getParentRoute: () => shell,
  path: 'keys',
  validateSearch: keysSearch,
  component: screen(() => import('~/screens/keys'), 'KeysScreen'),
});
const templatesRoute = createRoute({
  ...title('Templates'),
  getParentRoute: () => shell,
  path: 'templates',
  validateSearch: templatesSearch,
  component: screen(() => import('~/screens/templates'), 'TemplatesScreen'),
});
const webhooksRoute = createRoute({
  ...title('Webhooks'),
  getParentRoute: () => shell,
  path: 'webhooks',
  validateSearch: webhooksSearch,
  component: screen(() => import('~/screens/webhooks'), 'WebhooksScreen'),
});
const agentsRoute = createRoute({
  ...title('Agents'),
  getParentRoute: () => shell,
  path: 'agents',
  component: screen(() => import('~/screens/agents'), 'AgentsScreen'),
});
const settingsRoute = createRoute({
  ...title('Settings'),
  getParentRoute: () => shell,
  path: 'settings',
  component: screen(() => import('~/screens/settings'), 'SettingsScreen'),
});
const accessRoute = createRoute({
  ...title('Protect your dashboard'),
  getParentRoute: () => rootRoute,
  path: 'access',
  component: screen(() => import('~/screens/access'), 'AccessScreen'),
});
const setupRoute = createRoute({
  ...title('Cloudflare checks'),
  getParentRoute: () => rootRoute,
  path: 'setup',
  component: screen(() => import('~/screens/setup'), 'SetupScreen'),
});
const consentRoute = createRoute({
  ...title('Connect agent'),
  getParentRoute: () => rootRoute,
  path: 'consent',
  component: screen(() => import('~/screens/consent'), 'ConsentScreen'),
});

const routeTree = rootRoute.addChildren([
  shell.addChildren([
    home,
    startRoute,
    emailsRoute,
    inboundRoute,
    domainsRoute,
    domainRoute,
    suppressionsRoute,
    logsRoute,
    keysRoute,
    templatesRoute,
    webhooksRoute,
    agentsRoute,
    settingsRoute,
  ]),
  accessRoute,
  setupRoute,
  consentRoute,
]);

export const router = createRouter({
  routeTree,
  basepath: '/app',
  defaultPreload: 'intent',
  defaultPendingComponent: () => <Skeleton />,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
