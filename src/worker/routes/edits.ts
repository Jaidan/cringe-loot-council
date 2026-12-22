import { nameKey } from '../../core/names';
import { classEntry, classOf, entriesFromGroups, groupsFromEntries, isClassEntry } from '../../core/positions';
import { DEFAULT_SETTINGS, mergeSettings } from '../../core/settings';
import { SIM_PROFILES } from '../../core/specMap';
import type { Contested, Item, OrderGroups, StepKind } from '../../core/types';
import { BadRequest, newApp, officerName } from '../app';
import {
  auditStmt, bumpDecisionVersion, ensureDecisionStmt, loadSnapshot, replaceOrderStmts, setDecisionStmt, tickStmt,
  untickStmt, upsertCharacterStmt, upsertItemStmt,
} from '../db';

export const editRoutes = newApp();

async function requireItem(db: D1Database, itemId: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) throw new BadRequest('Unknown item');
  if (!(await db.prepare('SELECT 1 FROM items WHERE item_id = ?').bind(itemId).first())) throw new BadRequest('Unknown item');
}

async function readBody<T>(req: { json(): Promise<unknown> }): Promise<T> {
  const b = await req.json();
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequest('Expected a JSON object');
  return b as T;
}

const CONTESTED: Contested[] = ['yes', 'no', 'auto'];
const KINDS: StepKind[] = ['add', 'move', 'remove'];

async function conflict(db: D1Database, itemId: number, officer: boolean) {
  const s = await loadSnapshot(db);
  const decision = s.decisions.find((d) => d.itemId === itemId) ?? null;
  return {
    error: 'conflict',
    decision: decision && !officer ? { ...decision, note: null } : decision,
    groups: groupsFromEntries(s.orders.filter((o) => o.itemId === itemId)),
  };
}

editRoutes.put('/orders/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await readBody<{ groups: OrderGroups; version: number }>(c.req);
  const s = await loadSnapshot(c.env.DB);
  const known = new Map(s.characters.map((ch) => [nameKey(ch.name), ch.name]));
  const classes = new Set(s.characters.map((ch) => ch.class));
  if (!Number.isInteger(itemId) || itemId <= 0 || !s.items.some((i) => i.itemId === itemId)) throw new BadRequest('Unknown item');
  if (!Array.isArray(body.groups) || !Number.isInteger(body.version)) throw new BadRequest('Expected { groups, version }');
  if (!body.groups.every((g) => Array.isArray(g) && g.every((n) => typeof n === 'string'))) throw new BadRequest('Expected groups to be lists of names');
  const seen = new Set<string>();
  const groups = body.groups.map((g) => g.map((n) => {
    if (isClassEntry(n)) {
      const cls = classOf(n);
      if (!classes.has(cls)) throw new BadRequest(`Unknown class: ${cls}`);
      const k = classEntry(cls);
      if (seen.has(k)) throw new BadRequest(`${cls} is listed twice`);
      seen.add(k);
      return k;
    }
    const k = nameKey(String(n));
    if (!known.has(k)) throw new BadRequest(`Unknown raider: ${n}`);
    if (seen.has(k)) throw new BadRequest(`${n} is listed twice`);
    seen.add(k);
    return known.get(k)!;
  })).filter((g) => g.length > 0);

  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId, c.get('viewer').officer), 409);
  const before = groupsFromEntries(s.orders.filter((o) => o.itemId === itemId));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE decisions SET contested = 'yes' WHERE item_id = ? AND contested = 'auto'`).bind(itemId),
    ...replaceOrderStmts(c.env.DB, itemId, entriesFromGroups(itemId, groups)),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'order.save', `item:${itemId}`, before, groups, c.get('now')),
  ]);
  return c.json({ version: body.version + 1 });
});

editRoutes.put('/decisions/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await readBody<{ contested: Contested; note: string | null; version: number }>(c.req);
  if (!CONTESTED.includes(body.contested) || !Number.isInteger(body.version)) throw new BadRequest('Expected { contested, note, version }');
  const note = body.note ? String(body.note).slice(0, 2000) : null;
  await requireItem(c.env.DB, itemId);
  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId, c.get('viewer').officer), 409);
  await c.env.DB.batch([
    setDecisionStmt(c.env.DB, itemId, body.contested, note),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'decision.save', `item:${itemId}`, null, { contested: body.contested, note }, c.get('now')),
  ]);
  return c.json({ version: body.version + 1 });
});

editRoutes.put('/characters/:name', async (c) => {
  const name = c.req.param('name');
  const body = await readBody<{ simProfile?: string | null; active?: boolean }>(c.req);
  if (body.active !== undefined && typeof body.active !== 'boolean') throw new BadRequest('active must be true or false');
  const s = await loadSnapshot(c.env.DB);
  const ch = s.characters.find((x) => nameKey(x.name) === nameKey(name));
  if (!ch) throw new BadRequest('Unknown raider');
  if (body.simProfile !== undefined && body.simProfile !== null && !(SIM_PROFILES as readonly string[]).includes(body.simProfile)) throw new BadRequest('Unknown sim profile');
  const next = { ...ch, simProfile: body.simProfile === undefined ? ch.simProfile : body.simProfile, active: body.active ?? ch.active };
  await c.env.DB.batch([
    upsertCharacterStmt(c.env.DB, next, c.get('now')),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'character.save', `character:${ch.name}`, ch, next, c.get('now')),
  ]);
  return c.json(next);
});

editRoutes.put('/settings', async (c) => {
  const body = await readBody<{ settings: Record<string, unknown>; version: number }>(c.req);
  if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings) || !Number.isInteger(body.version)) throw new BadRequest('Expected { settings, version }');
  for (const [k, v] of Object.entries(body.settings)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) throw new BadRequest(`Unknown setting: ${k}`);
    const expected = typeof DEFAULT_SETTINGS[k as keyof typeof DEFAULT_SETTINGS];
    if (typeof v !== expected) throw new BadRequest(`${k} must be a ${expected === 'number' ? 'number' : 'string'}`);
    if (typeof v !== 'number') continue;
    if (!Number.isFinite(v) || v < 0) throw new BadRequest(`${k} must not be negative`);
    if ((k === 'contestedAt' || k === 'weightCap') && v <= 0) throw new BadRequest(`${k} must be greater than zero`);
  }
  const s = await loadSnapshot(c.env.DB);
  const next = mergeSettings({ ...s.settings, ...body.settings });
  // Update and audit row in one batch; the audit insert only fires if the update changed a row.
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE settings SET json = ?, version = version + 1 WHERE id = 1 AND version = ?').bind(JSON.stringify(next), body.version),
    c.env.DB.prepare('INSERT INTO audit_log (at,who,action,target,before,after) SELECT ?,?,?,?,?,? WHERE changes() = 1')
      .bind(c.get('now'), officerName(c.get('viewer')), 'settings.save', 'settings', JSON.stringify(s.settings), JSON.stringify(next)),
  ]);
  if ((r?.meta.changes ?? 0) !== 1) return c.json({ error: 'conflict', settings: s.settings, version: s.settingsVersion }, 409);
  return c.json({ settings: next, version: body.version + 1 });
});

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const strOrNull = (v: unknown) => v === null || typeof v === 'string';

editRoutes.put('/items/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await readBody<Record<string, unknown>>(c.req);
  if (!Number.isInteger(itemId) || itemId <= 0) throw new BadRequest('Unknown item');
  const s = await loadSnapshot(c.env.DB);
  const before = s.items.find((i) => i.itemId === itemId) ?? null;
  // Omitted fields keep their stored values; present fields must have the right type.
  const m = { ...(before ?? { name: '', raid: '', boss: '', slot: null, armorType: null, ilvl: null, quality: 'epic', tokenFor: null }), ...body } as Record<string, unknown>;
  if (!isStr(m.name) || !isStr(m.raid) || !isStr(m.boss)) throw new BadRequest('Expected name, raid and boss');
  if (!strOrNull(m.slot ?? null) || !strOrNull(m.armorType ?? null)) throw new BadRequest('slot and armorType must be text or null');
  if (m.ilvl != null && !Number.isInteger(m.ilvl)) throw new BadRequest('ilvl must be a whole number or null');
  if (m.quality != null && typeof m.quality !== 'string') throw new BadRequest('quality must be text');
  if (m.tokenFor != null && !(Array.isArray(m.tokenFor) && m.tokenFor.every((n) => Number.isInteger(n) && n > 0))) throw new BadRequest('tokenFor must be a list of item ids or null');
  const next: Item = {
    itemId, name: m.name, raid: m.raid, boss: m.boss, slot: (m.slot as string | null | undefined) ?? null, armorType: (m.armorType as string | null | undefined) ?? null,
    ilvl: (m.ilvl as number | null | undefined) ?? null, quality: (m.quality as string | null | undefined) ?? 'epic', tokenFor: (m.tokenFor as number[] | null | undefined) ?? null, isManual: true,
  };
  await c.env.DB.batch([upsertItemStmt(c.env.DB, next, c.get('now')), auditStmt(c.env.DB, officerName(c.get('viewer')), 'item.save', `item:${itemId}`, before, next, c.get('now'))]);
  return c.json(next);
});

editRoutes.put('/ticks', async (c) => {
  const body = await readBody<{ itemId: number; kind: StepKind; character: string; targetPosition: number | null; ticked: boolean }>(c.req);
  if (!KINDS.includes(body.kind) || !Number.isInteger(body.itemId) || !body.character) throw new BadRequest('Bad tick');
  if (body.targetPosition != null && !Number.isInteger(body.targetPosition)) throw new BadRequest('Bad tick');
  await requireItem(c.env.DB, body.itemId);
  const tick = { itemId: body.itemId, kind: body.kind, character: body.character, targetPosition: body.targetPosition ?? null };
  const who = officerName(c.get('viewer'));
  await c.env.DB.batch([
    body.ticked ? tickStmt(c.env.DB, tick, who, c.get('now')) : untickStmt(c.env.DB, tick),
    auditStmt(c.env.DB, who, body.ticked ? 'tick.set' : 'tick.clear', `item:${body.itemId}`, null, tick, c.get('now')),
  ]);
  return c.json({ ok: true });
});
