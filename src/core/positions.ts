import type { Index } from './index';
import { nameKey } from './names';
import type { OrderEntry, OrderGroups } from './types';

export interface RankedGroup { position: number; characters: string[] }

export function entriesFromGroups(itemId: number, groups: OrderGroups): OrderEntry[] {
  const out: OrderEntry[] = [];
  let position = 1;
  for (const g of groups) {
    if (g.length === 0) continue;
    for (const character of g) out.push({ itemId, position, character });
    position += g.length;
  }
  return out;
}

export function groupsFromEntries(entries: OrderEntry[]): OrderGroups {
  const byPos = new Map<number, string[]>();
  for (const e of [...entries].sort((a, b) => a.position - b.position)) byPos.set(e.position, [...(byPos.get(e.position) ?? []), e.character]);
  return [...byPos.keys()].sort((a, b) => a - b).map((p) => byPos.get(p)!);
}

export function rank(groups: OrderGroups): RankedGroup[] {
  const out: RankedGroup[] = [];
  let position = 1;
  for (const g of groups) {
    if (g.length === 0) continue;
    out.push({ position, characters: g });
    position += g.length;
  }
  return out;
}

/** Stored order minus received, inactive and unknown raiders, re-ranked. Uses the given groups if provided (what-if). */
export function effectiveOrder(ix: Index, itemId: number, groups?: OrderGroups): RankedGroup[] {
  const source = groups ?? groupsFromEntries(ix.orderOf(itemId));
  const kept = source.map((g) => g.filter((n) => {
    const c = ix.char(n);
    return !!c && c.active && !ix.hasReceived(n, itemId);
  }).map((n) => ix.char(n)!.name));
  const seen = new Set<string>();
  const deduped = kept.map((g) => g.filter((n) => { const k = nameKey(n); if (seen.has(k)) return false; seen.add(k); return true; }));
  return rank(deduped);
}

/** Raiders on the item's effective order. */
export function nameCount(ix: Index, itemId: number, groups?: OrderGroups): number {
  return effectiveOrder(ix, itemId, groups).reduce((n, g) => n + g.characters.length, 0);
}
