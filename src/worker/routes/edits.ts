import { nameKey } from '../../core/names';
import { entriesFromGroups, groupsFromEntries } from '../../core/positions';
import { mergeSettings } from '../../core/settings';
import { SIM_PROFILES } from '../../core/specMap';
import type { Contested, Item, OrderGroups, StepKind } from '../../core/types';
import { BadRequest, newApp, officerName } from '../app';
import {
  auditStmt, bumpDecisionVersion, ensureDecisionStmt, loadSnapshot, replaceOrderStmts, setDecisionStmt, tickStmt,
  untickStmt, upsertCharacterStmt, upsertItemStmt,
} from '../db';

export const editRoutes = newApp();

const CONTESTED: Contested[] = ['yes', 'no', 'auto'];
const KINDS: StepKind[] = ['add', 'move', 'remove'];

async function conflict(db: D1Database, itemId: number) {
  const s = await loadSnapshot(db);
  return {
    error: 'conflict',
    decision: s.decisions.find((d) => d.itemId === itemId) ?? null,
    groups: groupsFromEntries(s.orders.filter((o) => o.itemId === itemId)),
  };
}

editRoutes.put('/orders/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await c.req.json<{ groups: OrderGroups; version: number }>();
  const s = await loadSnapshot(c.env.DB);
  const known = new Map(s.characters.map((ch) => [nameKey(ch.name), ch.name]));
  if (!s.items.some((i) => i.itemId === itemId)) throw new BadRequest('Unknown item');
  if (!Array.isArray(body.groups) || !Number.isInteger(body.version)) throw new BadRequest('Expected { groups, version }');
  const seen = new Set<string>();
  const groups = body.groups.map((g) => g.map((n) => {
    const k = nameKey(String(n));
    if (!known.has(k)) throw new BadRequest(`Unknown raider: ${n}`);
    if (seen.has(k)) throw new BadRequest(`${n} is listed twice`);
    seen.add(k);
    return known.get(k)!;
  })).filter((g) => g.length > 0);

  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId), 409);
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
  const body = await c.req.json<{ contested: Contested; note: string | null; version: number }>();
  if (!CONTESTED.includes(body.contested) || !Number.isInteger(body.version)) throw new BadRequest('Expected { contested, note, version }');
  const note = body.note ? String(body.note).slice(0, 2000) : null;
  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId), 409);
  await c.env.DB.batch([
    setDecisionStmt(c.env.DB, itemId, body.contested, note),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'decision.save', `item:${itemId}`, null, { contested: body.contested, note }, c.get('now')),
  ]);
  return c.json({ version: body.version + 1 });
});

editRoutes.put('/characters/:name', async (c) => {
  const name = c.req.param('name');
  const body = await c.req.json<{ simProfile?: string | null; active?: boolean }>();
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
  const body = await c.req.json<{ settings: Record<string, unknown>; version: number }>();
  if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings) || !Number.isInteger(body.version)) throw new BadRequest('Expected { settings, version }');
  for (const [k, v] of Object.entries(body.settings)) {
    if (typeof v !== 'number') continue;
    if (!Number.isFinite(v) || v < 0) throw new BadRequest(`${k} must not be negative`);
    if ((k === 'contestedAt' || k === 'weightCap') && v <= 0) throw new BadRequest(`${k} must be greater than zero`);
  }
  const s = await loadSnapshot(c.env.DB);
  const next = mergeSettings({ ...s.settings, ...body.settings });
  const r = await c.env.DB.prepare('UPDATE settings SET json = ?, version = version + 1 WHERE id = 1 AND version = ?').bind(JSON.stringify(next), body.version).run();
  if ((r.meta.changes ?? 0) !== 1) return c.json({ error: 'conflict', settings: s.settings, version: s.settingsVersion }, 409);
  await auditStmt(c.env.DB, officerName(c.get('viewer')), 'settings.save', 'settings', s.settings, next, c.get('now')).run();
  return c.json({ settings: next, version: body.version + 1 });
});

editRoutes.put('/items/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await c.req.json<Partial<Item>>();
  if (!Number.isInteger(itemId) || itemId <= 0 || !body.name || !body.raid || !body.boss) throw new BadRequest('Expected name, raid and boss');
  const s = await loadSnapshot(c.env.DB);
  const before = s.items.find((i) => i.itemId === itemId) ?? null;
  const next: Item = {
    itemId, name: body.name, raid: body.raid, boss: body.boss, slot: body.slot ?? null, armorType: body.armorType ?? null,
    ilvl: body.ilvl ?? null, quality: body.quality ?? 'epic', tokenFor: body.tokenFor ?? before?.tokenFor ?? null, isManual: true,
  };
  await c.env.DB.batch([upsertItemStmt(c.env.DB, next, c.get('now')), auditStmt(c.env.DB, officerName(c.get('viewer')), 'item.save', `item:${itemId}`, before, next, c.get('now'))]);
  return c.json(next);
});

editRoutes.put('/ticks', async (c) => {
  const body = await c.req.json<{ itemId: number; kind: StepKind; character: string; targetPosition: number | null; ticked: boolean }>();
  if (!KINDS.includes(body.kind) || !Number.isInteger(body.itemId) || !body.character) throw new BadRequest('Bad tick');
  const tick = { itemId: body.itemId, kind: body.kind, character: body.character, targetPosition: body.targetPosition ?? null };
  await (body.ticked ? tickStmt(c.env.DB, tick, officerName(c.get('viewer')), c.get('now')) : untickStmt(c.env.DB, tick)).run();
  return c.json({ ok: true });
});
