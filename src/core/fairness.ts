import { buildIndex, inRaid, type Index } from './index';
import { nameKey } from './names';
import { effectiveOrder } from './positions';
import { raiderDemand } from './score';
import { countedEntries, hasSlot, type SlotEntry } from './slots';
import type { Item, OrderGroups, Settings, Snapshot } from './types';

/** `counted` is false when a better item for the same slot counts instead. */
export interface PositionValue { itemId: number; position: number; tieSize: number; value: number; counted: boolean }
export interface RaiderFairness {
  name: string; score: number; firsts: number; seconds: number; top3: number; shared: number; wants: number; received: number;
  positions: PositionValue[];
}
export interface FairnessReport { raiders: RaiderFairness[]; average: number; ahead: string[]; behind: string[] }

function weightAt(p: number, s: Settings): number {
  return p === 1 ? s.pos1 : p === 2 ? s.pos2 : p === 3 ? s.pos3 : s.posRest;
}

export function positionWeight(position: number, tieSize: number, s: Settings): number {
  let sum = 0;
  for (let p = position; p < position + tieSize; p++) sum += weightAt(p, s);
  return sum / tieSize;
}

/** `perRival` for every other raider on the effective order: a one-name order is worth nothing. */
export function contentionWeight(ix: Index, itemId: number, groups?: OrderGroups): number {
  const names = effectiveOrder(ix, itemId, groups).reduce((n, g) => n + g.characters.length, 0);
  return ix.snapshot.settings.perRival * Math.max(0, names - 1);
}

/** Frozen on a received item at import. */
export function awardWeight(ix: Index, itemId: number): number {
  return Math.max(ix.snapshot.settings.weightFloor, contentionWeight(ix, itemId));
}

/** Items with a saved order but no slot: they can't take part in the once-per-slot rule. */
export function orderedWithoutSlot(ix: Index): Item[] {
  return ix.snapshot.items.filter((it) => inRaid(ix, it) && ix.orderOf(it.itemId).length > 0 && !hasSlot(it.slot));
}

export function fairness(ix: Index, override?: { itemId: number; groups: OrderGroups }): FairnessReport {
  const s = ix.snapshot.settings;
  const rows = new Map<string, RaiderFairness>();
  const entries = new Map<string, SlotEntry[]>();
  for (const c of ix.activeChars) {
    rows.set(nameKey(c.name), { name: c.name, score: 0, firsts: 0, seconds: 0, top3: 0, shared: 0, wants: 0, received: 0, positions: [] });
    entries.set(nameKey(c.name), []);
  }

  for (const it of ix.snapshot.items) {
    if (!inRaid(ix, it)) continue;
    for (const c of ix.activeChars) if (raiderDemand(ix, it, c).demand > 0) rows.get(nameKey(c.name))!.wants++;
    const groups = override?.itemId === it.itemId ? override.groups : undefined;
    const order = effectiveOrder(ix, it.itemId, groups);
    const names = order.reduce((n, g) => n + g.characters.length, 0);
    const cw = contentionWeight(ix, it.itemId, groups);
    for (const g of order) {
      const value = cw * positionWeight(g.position, g.characters.length, s);
      for (const n of g.characters) {
        const r = rows.get(nameKey(n));
        if (!r) continue;
        r.positions.push({ itemId: it.itemId, position: g.position, tieSize: g.characters.length, value, counted: false });
        entries.get(nameKey(n))!.push({ itemId: it.itemId, slot: it.slot, value, received: false, position: g.position });
        if (g.position === 1) r.firsts++;
        if (g.position === 2) r.seconds++;
        if (g.position <= 3) r.top3++;
        if (names > 1) r.shared++;
      }
    }
  }
  for (const rec of ix.snapshot.received) {
    const it = ix.item(rec.itemId);
    const r = rows.get(nameKey(rec.character));
    if (!inRaid(ix, it) || !r) continue;
    entries.get(nameKey(rec.character))!.push({ itemId: rec.itemId, slot: it.slot, value: s.pos1 * rec.awardWeight, received: true, position: 0 });
    r.received++;
  }
  for (const [key, r] of rows) {
    const counted = countedEntries(entries.get(key)!);
    const planned = new Set<number>();
    for (const e of counted) { r.score += e.value; if (!e.received) planned.add(e.itemId); }
    for (const p of r.positions) p.counted = planned.has(p.itemId);
  }

  const raiders = [...rows.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const average = raiders.length ? raiders.reduce((t, r) => t + r.score, 0) / raiders.length : 0;
  return {
    raiders, average,
    ahead: average > 0 ? raiders.filter((r) => r.score > s.aheadAt * average).map((r) => r.name) : [],
    behind: average > 0 ? raiders.filter((r) => r.score < s.behindAt * average).map((r) => r.name) : [],
  };
}

export interface FairnessDelta { name: string; before: number; after: number }

export function whatIf(snapshot: Snapshot, itemId: number, groups: OrderGroups): FairnessDelta[] {
  const ix = buildIndex(snapshot);
  const before = fairness(ix);
  const after = fairness(ix, { itemId, groups });
  const b = new Map(before.raiders.map((r) => [r.name, r.score]));
  return after.raiders
    .map((r) => ({ name: r.name, before: b.get(r.name) ?? 0, after: r.score }))
    .filter((d) => Math.abs(d.after - d.before) > 1e-9);
}
