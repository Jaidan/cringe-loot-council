import { SELF } from 'cloudflare:test';

export const ORIGIN = 'https://example.com';
export const BASE = `${ORIGIN}/cringe/loot-council`;

export async function login(): Promise<string> {
  const r = await SELF.fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ passphrase: 'test-pass', name: 'Tester' }),
  });
  if (r.status !== 200) throw new Error(`login failed: ${r.status}`);
  return r.headers.get('Set-Cookie')!.split(';')[0]!;
}

export function put(path: string, body: unknown, cookie?: string, method = 'PUT') {
  return SELF.fetch(`${BASE}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

export async function state(cookie?: string) {
  const r = await SELF.fetch(`${BASE}/api/state`, { headers: cookie ? { Cookie: cookie } : {} });
  return (await r.json()) as any;
}
