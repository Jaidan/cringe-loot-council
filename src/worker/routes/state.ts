import { loadSnapshot } from '../db';
import { checkWrite, sessionCookie, signSession } from '../auth';
import { newApp } from '../app';

async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', enc.encode(v))));
  return crypto.subtle.timingSafeEqual(x!, y!);
}

export const stateRoutes = newApp();

stateRoutes.get('/me', (c) => c.json({
  ...c.get('viewer'),
  authMode: c.env.AUTH_MODE,
  // Lyporp's sign-in lives next to /me: /cringe/api/auth/login?next=<path>
  loginUrl: c.env.AUTH_MODE === 'lyporp' ? c.env.LYPORP_ME_URL.replace(/\/me$/, '/auth/login') : null,
}));

stateRoutes.get('/state', async (c) => {
  const s = await loadSnapshot(c.env.DB);
  if (!c.get('viewer').officer) s.decisions = s.decisions.map((d) => ({ ...d, note: null }));
  return c.json(s);
});

stateRoutes.post('/login', async (c) => {
  // Origin/JSON checks apply; officer check does not (this is how you become one).
  const guard = checkWrite(c.req.raw, { officer: true, who: 'login' });
  if (guard) return guard;
  if (c.env.AUTH_MODE !== 'passphrase' || !c.env.OFFICER_PASSPHRASE || !c.env.SESSION_SECRET) return c.json({ error: 'Passphrase login is off' }, 404);
  const body = await c.req.json<{ passphrase?: string; name?: string }>().catch(() => ({} as { passphrase?: string; name?: string }));
  const name = (body.name ?? '').trim().slice(0, 40);
  if (!(await safeEqual(String(body.passphrase ?? ''), c.env.OFFICER_PASSPHRASE)) || !name) return c.json({ error: 'Wrong passphrase' }, 401);
  c.header('Set-Cookie', sessionCookie(await signSession(name, c.env.SESSION_SECRET), c.env.BASE_PATH));
  return c.json({ officer: true, who: name });
});

stateRoutes.post('/logout', (c) => {
  // Anyone may clear their own cookie; keep the Origin/JSON checks only.
  const guard = checkWrite(c.req.raw, { officer: true, who: 'logout' });
  if (guard) return guard;
  c.header('Set-Cookie', sessionCookie('', c.env.BASE_PATH, 0));
  return c.json({ ok: true });
});
