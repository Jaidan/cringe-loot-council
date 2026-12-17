import { mergeSettings } from '../core/settings';
import type { Character, ChecklistTick, Contested, Item, OrderEntry, Received, Snapshot, TmbPrio, WishlistEntry } from '../core/types';

const MAX_PARAMS = 100;

export function chunkedInsert(db: D1Database, table: string, columns: string[], rows: unknown[][], verb = 'INSERT'): D1PreparedStatement[] {
  const perRow = columns.length;
  const rowsPerStmt = Math.max(1, Math.floor(MAX_PARAMS / perRow));
  const out: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += rowsPerStmt) {
    const chunk = rows.slice(i, i + rowsPerStmt);
    const values = chunk.map(() => `(${columns.map(() => '?').join(',')})`).join(',');
    out.push(db.prepare(`${verb} INTO ${table} (${columns.join(',')}) VALUES ${values}`).bind(...chunk.flat()));
  }
  return out;
}

export async function loadSnapshot(db: D1Database): Promise<Snapshot> {
  const [items, chars, sims, wl, rec, dec, ord, prios, ticks, settings] = await db.batch([
    db.prepare('SELECT * FROM items'),
    db.prepare('SELECT * FROM characters ORDER BY name'),
    db.prepare('SELECT * FROM sim_results'),
    db.prepare('SELECT * FROM wishlist_entries'),
    db.prepare('SELECT * FROM received'),
    db.prepare('SELECT * FROM decisions'),
    db.prepare('SELECT * FROM loot_order ORDER BY item_id, position'),
    db.prepare('SELECT * FROM tmb_prios_snapshot'),
    db.prepare('SELECT * FROM checklist_ticks'),
    db.prepare('SELECT json, version FROM settings WHERE id = 1'),
  ]);
  const rows = (r: D1Result | undefined) => (r?.results ?? []) as any[];
  const st = rows(settings)[0] ?? { json: '{}', version: 0 };
  return {
    items: rows(items).map((r): Item => ({
      itemId: r.item_id, name: r.name, raid: r.raid, boss: r.boss, slot: r.slot, armorType: r.armor_type, ilvl: r.ilvl,
      quality: r.quality, tokenFor: r.token_for ? JSON.parse(r.token_for) : null, isManual: !!r.is_manual,
    })),
    characters: rows(chars).map((r): Character => ({ name: r.name, class: r.class, tmbSpec: r.tmb_spec, simProfile: r.sim_profile, active: !!r.active })),
    simResults: rows(sims).map((r) => ({ simProfile: r.sim_profile, itemId: r.item_id, rating: r.rating, gain: r.gain, metric: r.metric })),
    wishlist: rows(wl).map((r): WishlistEntry => ({ character: r.character, itemId: r.item_id, rank: r.rank, isOffspec: !!r.is_offspec })),
    received: rows(rec).map((r): Received => ({ character: r.character, itemId: r.item_id, receivedAt: r.received_at, awardWeight: r.award_weight })),
    decisions: rows(dec).map((r) => ({ itemId: r.item_id, contested: r.contested as Contested, note: r.note, version: r.version })),
    orders: rows(ord).map((r): OrderEntry => ({ itemId: r.item_id, position: r.position, character: r.character })),
    tmbPrios: rows(prios).map((r): TmbPrio => ({ itemId: r.item_id, character: r.character, rank: r.rank, isReceived: !!r.is_received })),
    ticks: rows(ticks).map((r): ChecklistTick => ({ itemId: r.item_id, kind: r.kind, character: r.character, targetPosition: r.target_position === 0 ? null : r.target_position })),
    settings: mergeSettings(JSON.parse(st.json)),
    settingsVersion: st.version,
  };
}

export function upsertItemStmt(db: D1Database, i: Item, now: string) {
  return db.prepare(`INSERT INTO items (item_id,name,raid,boss,slot,armor_type,ilvl,quality,token_for,is_manual,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(item_id) DO UPDATE SET name=excluded.name, raid=excluded.raid, boss=excluded.boss, slot=excluded.slot,
      armor_type=excluded.armor_type, ilvl=excluded.ilvl, quality=excluded.quality, token_for=excluded.token_for,
      is_manual=excluded.is_manual, updated_at=excluded.updated_at`)
    .bind(i.itemId, i.name, i.raid, i.boss, i.slot, i.armorType, i.ilvl, i.quality, i.tokenFor ? JSON.stringify(i.tokenFor) : null, i.isManual ? 1 : 0, now);
}

export function upsertCharacterStmt(db: D1Database, c: Character, now: string) {
  return db.prepare(`INSERT INTO characters (name,class,tmb_spec,sim_profile,active,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(name) DO UPDATE SET class=excluded.class, tmb_spec=excluded.tmb_spec, sim_profile=excluded.sim_profile,
      active=excluded.active, updated_at=excluded.updated_at`)
    .bind(c.name, c.class, c.tmbSpec, c.simProfile, c.active ? 1 : 0, now);
}

export function replaceWishlistStmts(db: D1Database, rows: WishlistEntry[]) {
  return [db.prepare('DELETE FROM wishlist_entries'),
    ...chunkedInsert(db, 'wishlist_entries', ['character', 'item_id', 'rank', 'is_offspec'], rows.map((w) => [w.character, w.itemId, w.rank, w.isOffspec ? 1 : 0]))];
}

export function replacePriosStmts(db: D1Database, rows: TmbPrio[]) {
  return [db.prepare('DELETE FROM tmb_prios_snapshot'),
    ...chunkedInsert(db, 'tmb_prios_snapshot', ['item_id', 'character', 'rank', 'is_received'], rows.map((p) => [p.itemId, p.character, p.rank, p.isReceived ? 1 : 0]))];
}

export function insertReceivedStmts(db: D1Database, rows: Received[]) {
  return chunkedInsert(db, 'received', ['character', 'item_id', 'received_at', 'award_weight'], rows.map((r) => [r.character, r.itemId, r.receivedAt, r.awardWeight]), 'INSERT OR IGNORE');
}

export function replaceSimProfileStmts(db: D1Database, profiles: string[], rows: { simProfile: string; itemId: number; rating: string; gain: number; metric: string }[]) {
  return [
    ...profiles.map((p) => db.prepare('DELETE FROM sim_results WHERE sim_profile = ?').bind(p)),
    ...chunkedInsert(db, 'sim_results', ['sim_profile', 'item_id', 'rating', 'gain', 'metric'], rows.map((r) => [r.simProfile, r.itemId, r.rating, r.gain, r.metric]), 'INSERT OR REPLACE'),
  ];
}

export function ensureDecisionStmt(db: D1Database, itemId: number) {
  return db.prepare('INSERT OR IGNORE INTO decisions (item_id) VALUES (?)').bind(itemId);
}

/** Atomically claims the next version. False means another officer saved first. */
export async function bumpDecisionVersion(db: D1Database, itemId: number, expected: number): Promise<boolean> {
  const r = await db.prepare('UPDATE decisions SET version = version + 1 WHERE item_id = ? AND version = ?').bind(itemId, expected).run();
  return (r.meta.changes ?? 0) === 1;
}

export function setDecisionStmt(db: D1Database, itemId: number, contested: Contested, note: string | null) {
  return db.prepare('UPDATE decisions SET contested = ?, note = ? WHERE item_id = ?').bind(contested, note, itemId);
}

export function replaceOrderStmts(db: D1Database, itemId: number, entries: OrderEntry[]) {
  return [db.prepare('DELETE FROM loot_order WHERE item_id = ?').bind(itemId),
    ...chunkedInsert(db, 'loot_order', ['item_id', 'position', 'character'], entries.map((e) => [e.itemId, e.position, e.character]))];
}

export function tickStmt(db: D1Database, t: ChecklistTick, who: string, now: string) {
  return db.prepare('INSERT OR REPLACE INTO checklist_ticks (item_id,kind,character,target_position,ticked_by,ticked_at) VALUES (?,?,?,?,?,?)')
    .bind(t.itemId, t.kind, t.character, t.targetPosition ?? 0, who, now);
}

export function untickStmt(db: D1Database, t: ChecklistTick) {
  return db.prepare('DELETE FROM checklist_ticks WHERE item_id=? AND kind=? AND character=? AND target_position=?')
    .bind(t.itemId, t.kind, t.character, t.targetPosition ?? 0);
}

export function auditStmt(db: D1Database, who: string, action: string, target: string, before: unknown, after: unknown, now: string) {
  return db.prepare('INSERT INTO audit_log (at,who,action,target,before,after) VALUES (?,?,?,?,?,?)')
    .bind(now, who, action, target, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after));
}

export function importStmt(db: D1Database, kind: string, filename: string | null, who: string, summary: string[], now: string) {
  return db.prepare('INSERT INTO imports (kind,filename,uploaded_by,uploaded_at,summary) VALUES (?,?,?,?,?)')
    .bind(kind, filename, who, now, JSON.stringify(summary));
}
