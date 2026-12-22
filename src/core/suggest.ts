import { inRaid, type Index } from './index';
import { fairness } from './fairness';
import { wants } from './score';
import type { OrderGroups } from './types';

/**
 * Suggested loot order: only raiders who wishlisted the item (or, for a tier token, one of the pieces it buys).
 * Sims still drive demand and contested scores, but a sim alone never puts someone in a loot order.
 */
export function suggestOrder(ix: Index, itemId: number): OrderGroups {
  const it = ix.item(itemId);
  if (!inRaid(ix, it)) return [];
  const scores = new Map(fairness(ix).raiders.map((r) => [r.name, r.score]));
  return wants(ix, it)
    .filter((d) => d.wish)
    .sort((a, b) =>
      b.demand - a.demand ||
      (scores.get(a.character.name) ?? 0) - (scores.get(b.character.name) ?? 0) ||
      (b.sim?.gain ?? 0) - (a.sim?.gain ?? 0) ||
      a.character.name.localeCompare(b.character.name))
    .map((d) => [d.character.name]);
}
