import { buildIndex, inRaid, type Index } from './index';
import { effectiveOrder } from './positions';
import { contestedScore, effectiveContested, raiderDemand } from './score';
import type { Item, OrderGroups, Settings, Snapshot } from './types';
import { nameKey } from './names';

export interface PositionValue { itemId: number; position: number; tieSize: number; value: number }
export interface RaiderFairness {
  name: string; score: number; firsts: number; seconds: number; top3: number; wants: number; received: number;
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

export function contentionWeight(ix: Index, it: Item): number {
  const s = ix.snapshot.settings;
  return Math.min(s.weightCap, Math.max(s.weightFloor, contestedScore(ix, it) / s.contestedAt));
}

export function fairness(ix: Index, override?: { itemId: number; groups: OrderGroups }): FairnessReport {
  const s = ix.snapshot.settings;
  const rows = new Map<string, RaiderFairness>();
  for (const c of ix.activeChars) rows.set(nameKey(c.name), { name: c.name, score: 0, firsts: 0, seconds: 0, top3: 0, wants: 0, received: 0, positions: [] });

  for (const it of ix.snapshot.items) {
    if (!inRaid(ix, it) || !effectiveContested(ix, it)) continue;
    for (const c of ix.activeChars) if (raiderDemand(ix, it, c).demand > 0) rows.get(nameKey(c.name))!.wants++;
    const groups = override?.itemId === it.itemId ? override.groups : undefined;
    const order = effectiveOrder(ix, it.itemId, groups);
    if (order.length === 0) continue;
    const cw = contentionWeight(ix, it);
    for (const g of order) {
      const value = cw * positionWeight(g.position, g.characters.length, s);
      for (const n of g.characters) {
        const r = rows.get(nameKey(n));
        if (!r) continue;
        r.score += value;
        r.positions.push({ itemId: it.itemId, position: g.position, tieSize: g.characters.length, value });
        if (g.position === 1) r.firsts++;
        if (g.position === 2) r.seconds++;
        if (g.position <= 3) r.top3++;
      }
    }
  }
  for (const rec of ix.snapshot.received) {
    if (!inRaid(ix, ix.item(rec.itemId))) continue;
    const r = rows.get(nameKey(rec.character));
    if (!r) continue;
    r.score += s.pos1 * rec.awardWeight;
    r.received++;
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
