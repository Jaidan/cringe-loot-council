import { BadRequest, newApp } from './app';
import { checkWrite, resolveViewer } from './auth';
import type { Env } from './env';
import { editRoutes } from './routes/edits';
import { exportRoutes } from './routes/exports';
import { importRoutes } from './routes/imports';
import { stateRoutes } from './routes/state';

const api = newApp().basePath('/api');
api.use('*', async (c, next) => {
  const viewer = await resolveViewer(c.req.raw, c.env);
  c.set('viewer', viewer);
  c.set('now', new Date().toISOString());
  // Only these two exact POST routes do their own guard (login cannot require an officer; logout need not).
  const selfGuarded = c.req.method === 'POST' && (c.req.path === '/api/login' || c.req.path === '/api/logout');
  if (!selfGuarded) {
    const refused = checkWrite(c.req.raw, viewer);
    if (refused) return refused;
  }
  await next();
});
api.onError((err, c) => {
  if (err instanceof BadRequest || err instanceof SyntaxError) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong' }, 500);
});
api.route('/', stateRoutes);
api.route('/', editRoutes);
api.route('/imports', importRoutes);
api.route('/exports', exportRoutes);

export { api };

/** No script-src CSP: the page needs Google Fonts and the Wowhead tooltips script. */
function hardened(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set('Content-Security-Policy', "frame-ancestors 'self'");
  out.headers.set('X-Content-Type-Options', 'nosniff');
  return out;
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const base = env.BASE_PATH.replace(/\/$/, '');
  if (url.pathname === base) return new Response(null, { status: 301, headers: { Location: `${base}/` } });
  if (!url.pathname.startsWith(`${base}/`)) return new Response('Not found', { status: 404 });
  const inner = new URL(req.url);
  inner.pathname = url.pathname.slice(base.length);
  const forwarded = new Request(inner, req);
  if (inner.pathname.startsWith('/api/')) return api.fetch(forwarded, env, ctx);
  return env.ASSETS.fetch(forwarded);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return hardened(await route(req, env, ctx));
  },
} satisfies ExportedHandler<Env>;
