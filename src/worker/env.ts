export type AuthMode = 'lyporp' | 'access' | 'passphrase';
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BASE_PATH: string;
  AUTH_MODE: AuthMode;
  LYPORP_ME_URL: string;
  LYPORP_SIMS_URL?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  OFFICER_PASSPHRASE?: string;
  SESSION_SECRET?: string;
}
