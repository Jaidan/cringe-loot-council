import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.resolve('migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // installed workerd (via pool-workers) supports up to 2026-08-22; wrangler.jsonc keeps 2026-12-01
          compatibilityDate: '2026-08-22',
          bindings: {
            TEST_MIGRATIONS: migrations,
            AUTH_MODE: 'passphrase',
            OFFICER_PASSPHRASE: 'test-pass',
            SESSION_SECRET: 'test-secret',
            BASE_PATH: '/cringe/loot-council',
          },
        },
      }),
    ],
    test: {
      include: ['tests/worker/**/*.test.ts'],
      setupFiles: ['./tests/worker/apply-migrations.ts'],
    },
  };
});
