import type { D1Migration } from 'cloudflare:test';
import type { Env as AppEnv } from '../../src/worker/env';

// @cloudflare/vitest-plugin types `env` from cloudflare:test as the global
// Cloudflare.Env (there is no ProvidedEnv), so augment that interface.
declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
