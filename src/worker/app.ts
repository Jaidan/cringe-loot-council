import { Hono } from 'hono';
import type { Viewer } from './auth';
import type { Env } from './env';

export type AppEnv = { Bindings: Env; Variables: { viewer: Viewer; now: string } };
export const newApp = () => new Hono<AppEnv>();
export const officerName = (v: Viewer) => (v.officer ? v.who : 'anonymous');
export class BadRequest extends Error {}
