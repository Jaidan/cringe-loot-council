import type { Index } from './index';
import { nameKey } from './names';
import type { OrderEntry, OrderGroups } from './types';

export interface RankedGroup { position: number; characters: string[] }

/** A loot-order entry can name a whole class instead of one raider: "@warrior" = every active warrior. */
export const CLASS_PREFIX = '@';
export const isClassEntry = (entry: string) => entry.startsWith(CLASS_PREFIX);
export const classEntry = (cls: string) => CLASS_PREFIX + cls.trim().toLowerCase();
export const classOf = (entry: string) => entry.slice(CLASS_PREFIX.length).trim().toLowerCase();

/** The raiders an entry stands for: itself, or for a class entry every active raider of that class, by name. */
export function expandEntry(ix: Index, entry: string): string[] {
  if (!isClassEntry(entry)) return [entry];
  const cls = classOf(entry);
  return ix.activeChars.filter((c) => c.class === cls).map((c) => c.name).sort((a, b) => a.localeCompare(b));
}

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

/**
 * Stored order minus received, inactive and unknown raiders, re-ranked. Uses the given groups if provided (what-if).
 * A class entry becomes a tie of every active raider of that class; anyone already placed higher keeps that place.
 */
export function effectiveOrder(ix: Index, itemId: number, groups?: OrderGroups): RankedGroup[] {
  const source = (groups ?? groupsFromEntries(ix.orderOf(itemId))).map((g) => g.flatMap((n) => expandEntry(ix, n)));
  const kept = source.map((g) => g.filter((n) => {
    const c = ix.char(n);
    return !!c && c.active && !ix.hasReceived(n, itemId);
  }).map((n) => ix.char(n)!.name));
  const seen = new Set<string>();
  const deduped = kept.map((g) => g.filter((n) => { const k = nameKey(n); if (seen.has(k)) return false; seen.add(k); return true; }));
  return rank(deduped);
}
