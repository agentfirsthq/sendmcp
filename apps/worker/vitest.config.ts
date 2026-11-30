import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: '../../wrangler.jsonc' },
      miniflare: {
        bindings: {
          // Overrides the sign-in token, so tests never need the OAuth flow to call the API.
          CLOUDFLARE_API_TOKEN: 'test-token',
          CLOUDFLARE_ACCOUNT_ID: 'acc1',
          CF_OAUTH_CLIENT_ID: 'client1',
          CF_OAUTH_REDIRECT: '',
          CF_OAUTH_SCOPES: 'user-details.read offline_access',
          // Requests to http://localhost skip Access; any other host goes through the real gate.
          LOCAL_DEV: '1',
          TEST_MIGRATIONS: await readD1Migrations('migrations'),
        },
      },
    }),
  ],
  test: { setupFiles: ['test/setup.ts'] },
}));
