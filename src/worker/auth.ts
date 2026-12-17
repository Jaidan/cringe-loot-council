import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Env } from './env';

export type Viewer = { officer: true; who: string } | { officer: false; who: null; authError?: string };
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const NOT_OFFICER: Viewer = { officer: false, who: null };
const FAILED: Viewer = { officer: false, who: null, authError: 'Sign-in check failed' };
const SESSION_DAYS = 30;

function cookieValue(req: Request, name: string): string | null {
  const raw = req.headers.get('Cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const enc = new TextEncoder();

function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function signSession(who: string, secret: string, now = Date.now()): Promise<string> {
  const payload = `${encodeURIComponent(who)}.${now + SESSION_DAYS * 86400_000}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), enc.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Returns the signed-in name, or null on any problem (fails closed). */
export async function verifySession(cookie: string, secret: string, now = Date.now()): Promise<string | null> {
  try {
    const parts = cookie.split('.');
    if (parts.length !== 3) return null;
    const [who, exp, sig] = parts as [string, string, string];
    const sigBytes = fromBase64Url(sig);
    if (!sigBytes) return null;
    // crypto.subtle.verify compares the MAC in constant time.
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), sigBytes, enc.encode(`${who}.${exp}`));
    if (!ok) return null;
    const expiry = Number(exp);
    if (!Number.isFinite(expiry) || expiry < now) return null;
    return decodeURIComponent(who);
  } catch {
    return null;
  }
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export async function resolveViewer(req: Request, env: Env, fetcher: Fetcher = fetch, now = Date.now()): Promise<Viewer> {
  if (env.AUTH_MODE === 'lyporp') {
    const cookie = req.headers.get('Cookie');
    if (!cookie) return NOT_OFFICER;
    try {
      const r = await fetcher(env.LYPORP_ME_URL, { headers: { Cookie: cookie, Accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
      if (!r.ok) return FAILED;
      const data = (await r.json()) as { user?: { officer?: boolean; display?: string } | null };
      return data.user?.officer === true ? { officer: true, who: data.user.display || 'officer' } : NOT_OFFICER;
    } catch {
      return FAILED;
    }
  }
  if (env.AUTH_MODE === 'access') {
    const token = req.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) return NOT_OFFICER;
    try {
      jwks ??= createRemoteJWKSet(new URL(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`));
      const { payload } = await jwtVerify(token, jwks, { issuer: `https://${env.ACCESS_TEAM_DOMAIN}`, audience: env.ACCESS_AUD });
      return typeof payload.email === 'string' ? { officer: true, who: payload.email } : NOT_OFFICER;
    } catch {
      return FAILED;
    }
  }
  const cookie = cookieValue(req, 'lc_session');
  if (!cookie || !env.SESSION_SECRET) return NOT_OFFICER;
  const who = await verifySession(cookie, env.SESSION_SECRET, now);
  return who ? { officer: true, who } : NOT_OFFICER;
}

export function sessionCookie(value: string, basePath: string, maxAgeSeconds = SESSION_DAYS * 86400): string {
  return `lc_session=${encodeURIComponent(value)}; Path=${basePath || '/'}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

const deny = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });

/** Returns a Response to send if the write must be refused, else null. */
export function checkWrite(req: Request, viewer: Viewer): Response | null {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const origin = req.headers.get('Origin');
  if (!origin || origin !== new URL(req.url).origin) return deny(403, 'Cross-site request refused');
  if (!(req.headers.get('Content-Type') ?? '').startsWith('application/json')) return deny(403, 'Expected a JSON request');
  if (!viewer.officer) return viewer.authError ? deny(503, viewer.authError) : deny(401, 'Officers only');
  return null;
}
