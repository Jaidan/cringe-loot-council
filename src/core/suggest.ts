import { inRaid, type Index } from './index';
import { fairness } from './fairness';
import { wants } from './score';
import type { OrderGroups } from './types';

export function suggestOrder(ix: Index, itemId: number): OrderGroups {
  const it = ix.item(itemId);
  if (!inRaid(ix, it)) return [];
  const scores = new Map(fairness(ix).raiders.map((r) => [r.name, r.score]));
  return wants(ix, it)
    .sort((a, b) =>
      b.demand - a.demand ||
      (scores.get(a.character.name) ?? 0) - (scores.get(b.character.name) ?? 0) ||
      (b.sim?.gain ?? 0) - (a.sim?.gain ?? 0) ||
      a.character.name.localeCompare(b.character.name))
    .map((d) => [d.character.name]);
}
