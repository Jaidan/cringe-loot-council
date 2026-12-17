import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, test, vi } from 'vitest';
import { checkWrite, resolveViewer, verifyAccessToken, signSession, verifySession } from '../../src/worker/auth';
import type { Env } from '../../src/worker/env';

const base: Env = {
  DB: undefined as any, ASSETS: undefined as any, BASE_PATH: '/cringe/loot-council', AUTH_MODE: 'lyporp',
  LYPORP_ME_URL: 'https://lyporp.com/cringe/api/me', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', SESSION_SECRET: 's3cret', OFFICER_PASSPHRASE: 'pw',
};
const req = (headers: Record<string, string> = {}, method = 'GET') => new Request('https://lyporp.com/cringe/loot-council/api/state', { method, headers });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('lyporp mode', () => {
  test('officer', async () => {
    const f = vi.fn(async () => json({ user: { display: 'Velgah', officer: true }, login_ready: true }));
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f)).toEqual({ officer: true, who: 'Velgah' });
    expect(f).toHaveBeenCalledWith('https://lyporp.com/cringe/api/me', expect.objectContaining({ headers: expect.objectContaining({ Cookie: 'sid=1' }) }));
  });
  test('signed-in non-officer and anonymous', async () => {
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, async () => json({ user: { display: 'X', officer: false } }))).toEqual({ officer: false, who: null });
    const f = vi.fn();
    expect(await resolveViewer(req(), base, f as any)).toEqual({ officer: false, who: null });
    expect(f).not.toHaveBeenCalled();
  });
  test.each([401, 403])('logged-out visitor answered %i is not an officer, not a failure', async (status) => {
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, async () => json({ error: 'nope' }, status))).toEqual({ officer: false, who: null });
  });
  test('302 and 500 from the sign-in check still fail closed', async () => {
    for (const f of [async () => new Response(null, { status: 302, headers: { Location: 'https://x' } }), async () => json({ error: 'boom' }, 500)]) {
      expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f)).toEqual({ officer: false, who: null, authError: 'Sign-in check failed' });
    }
  });
  test('failures fail closed with authError', async () => {
    for (const f of [async () => json({ error: 'down' }, 502), async () => new Response('<html>'), async () => { throw new Error('net'); }]) {
      expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f as any)).toEqual({ officer: false, who: null, authError: 'Sign-in check failed' });
    }
  });
});

describe('access mode', () => {
  test('missing assertion is not an officer', async () => {
    expect(await resolveViewer(req(), { ...base, AUTH_MODE: 'access', ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com', ACCESS_AUD: 'aud' })).toEqual({ officer: false, who: null });
  });
});

describe('access token mapping', () => {
  const iss = 'https://x.cloudflareaccess.com';
  const setup = async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k1' };
    const keys = createLocalJWKSet({ keys: [jwk] });
    const mk = (o: { aud?: string; iss?: string; exp?: string; key?: CryptoKey; kid?: string } = {}) =>
      new SignJWT({ email: 'o@x.com' }).setProtectedHeader({ alg: 'RS256', kid: o.kid ?? 'k1' }).setIssuer(o.iss ?? iss)
        .setAudience(o.aud ?? 'aud').setExpirationTime(o.exp ?? '1h').sign(o.key ?? privateKey);
    return { keys, mk, other };
  };
  test('valid is officer', async () => {
    const { keys, mk } = await setup();
    expect(await verifyAccessToken(await mk(), keys, iss, 'aud')).toEqual({ officer: true, who: 'o@x.com' });
  });
  test('definitely invalid tokens are plain not-officer', async () => {
    const { keys, mk, other } = await setup();
    for (const t of [await mk({ exp: '-1h' }), await mk({ aud: 'nope' }), await mk({ iss: 'https://evil' }), await mk({ key: other.privateKey }), await mk({ kid: 'zzz' }), 'garbage']) {
      expect(await verifyAccessToken(t, keys, iss, 'aud')).toEqual({ officer: false, who: null });
    }
  });
  test('infrastructure faults throw (mapped to FAILED by resolveViewer)', async () => {
    const { mk } = await setup();
    await expect(verifyAccessToken(await mk(), async () => { throw new Error('fetch failed'); }, iss, 'aud')).rejects.toThrow();
  });
});

describe('misc auth hardening', () => {
  test('unknown AUTH_MODE fails closed', async () => {
    expect(await resolveViewer(req({ Cookie: 'lc_session=x' }), { ...base, AUTH_MODE: 'pasphrase' as any })).toEqual({ officer: false, who: null, authError: 'Sign-in check failed' });
  });
  test('malformed cookie escape is not an officer, not a throw', async () => {
    expect(await resolveViewer(req({ Cookie: 'lc_session=%E0' }), { ...base, AUTH_MODE: 'passphrase' })).toEqual({ officer: false, who: null });
  });
  test('names with dots round-trip', async () => {
    const now = 1_800_000_000_000;
    expect(await verifySession(await signSession('J.Smith', 's3cret', now), 's3cret', now)).toBe('J.Smith');
    expect(await verifySession(await signSession('Zoë 日本', 's3cret', now), 's3cret', now)).toBe('Zoë 日本');
  });
  test('lyporp redirect is a failure', async () => {
    const f = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://x' } }));
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f)).toEqual({ officer: false, who: null, authError: 'Sign-in check failed' });
    expect(f).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'manual' }));
  });
});

describe('passphrase sessions', () => {
  test('round trip, tamper and expiry', async () => {
    const now = 1_800_000_000_000;
    const cookie = await signSession('Velgah', 's3cret', now);
    expect(await verifySession(cookie, 's3cret', now + 1000)).toBe('Velgah');
    expect(await verifySession(`${btoa('Mallory').replace(/=+$/, '')}.${cookie.split('.').slice(1).join('.')}`, 's3cret', now)).toBeNull();
    expect(await verifySession(cookie, 'other', now)).toBeNull();
    expect(await verifySession(cookie, 's3cret', now + 31 * 86400_000)).toBeNull();
    const env = { ...base, AUTH_MODE: 'passphrase' as const };
    expect(await resolveViewer(req({ Cookie: `lc_session=${encodeURIComponent(cookie)}` }), env, undefined, now)).toEqual({ officer: true, who: 'Velgah' });
  });
});

describe('verifySession fails closed', () => {
  test('malformed input', async () => {
    const now = 1_800_000_000_000;
    const cookie = await signSession('Velgah', 's3cret', now);
    const [who, exp] = cookie.split('.');
    for (const bad of ['', 'a.b', `${who}.${exp}.`, `${who}.${exp}.!!!`, `${who}.${exp}.AAAA`, `${who}.NaN.${cookie.split('.')[2]}`]) {
      expect(await verifySession(bad, 's3cret', now)).toBeNull();
    }
  });
});

describe('checkWrite', () => {
  const officer = { officer: true as const, who: 'V' };
  const w = (h: Record<string, string>) => req(h, 'PUT');
  test('origin and content type', () => {
    expect(checkWrite(w({ 'Content-Type': 'application/json' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'application/json', Origin: 'https://evil.example' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'text/plain', Origin: 'https://lyporp.com' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'application/json; charset=utf-8', Origin: 'https://lyporp.com' }), officer)).toBeNull();
  });
  test('auth states', () => {
    const h = { 'Content-Type': 'application/json', Origin: 'https://lyporp.com' };
    expect(checkWrite(w(h), { officer: false, who: null })?.status).toBe(401);
    expect(checkWrite(w(h), { officer: false, who: null, authError: 'Sign-in check failed' })?.status).toBe(503);
  });
  test('GET is always allowed', () => { expect(checkWrite(req(), { officer: false, who: null })).toBeNull(); });
});
