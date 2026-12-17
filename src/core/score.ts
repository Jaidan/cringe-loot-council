import type { Index } from './index';
import type { Character, Item, SimResult, WishlistEntry } from './types';

export interface Demand { character: Character; demand: number; sim?: SimResult; wish?: WishlistEntry }
export type Suggestion = 'contested' | 'borderline' | 'uncontested';

const RATING_RANK = { pass: 0, if_free: 1, need: 2 } as const;

function relatedIds(it: Item): number[] {
  return [it.itemId, ...(it.tokenFor ?? [])];
}

export function raiderDemand(ix: Index, it: Item, c: Character): Demand {
  const s = ix.snapshot.settings;
  const out: Demand = { character: c, demand: 0 };
  if (!c.active || ix.hasReceived(c.name, it.itemId)) return out;
  for (const id of relatedIds(it)) {
    const sim = c.simProfile ? ix.sim(c.simProfile, id) : undefined;
    const wish = ix.wish(c.name, id);
    const simW = sim?.rating === 'need' ? s.simNeed : sim?.rating === 'if_free' ? s.simIfFree : 0;
    const wlW = !wish ? 0 : wish.isOffspec ? s.wlOffspec : wish.rank <= 3 ? s.wlTop : wish.rank <= 10 ? s.wlMid : s.wlLow;
    out.demand = Math.max(out.demand, simW, wlW);
    if (sim && (!out.sim || RATING_RANK[sim.rating] > RATING_RANK[out.sim.rating] || (sim.rating === out.sim.rating && sim.gain > out.sim.gain))) out.sim = sim;
    if (wish && (!out.wish || wish.rank < out.wish.rank)) out.wish = wish;
  }
  return out;
}

export function wants(ix: Index, it: Item): Demand[] {
  return ix.activeChars
    .map((c) => raiderDemand(ix, it, c))
    .filter((d) => d.demand > 0)
    .sort((a, b) => b.demand - a.demand || (b.sim?.gain ?? 0) - (a.sim?.gain ?? 0) || a.character.name.localeCompare(b.character.name));
}

export function contestedScore(ix: Index, it: Item): number {
  return ix.activeChars.reduce((sum, c) => sum + raiderDemand(ix, it, c).demand, 0);
}

export function suggestion(ix: Index, it: Item): Suggestion {
  const s = ix.snapshot.settings;
  const score = contestedScore(ix, it);
  if (score >= s.contestedAt) return 'contested';
  if (score <= s.uncontestedAt) return 'uncontested';
  return 'borderline';
}

export function effectiveContested(ix: Index, it: Item): boolean {
  const d = ix.decision(it.itemId);
  if (d?.contested === 'yes') return true;
  if (d?.contested === 'no') return false;
  return suggestion(ix, it) === 'contested';
}

export function needsDiscussion(ix: Index, it: Item): boolean {
  // Judged across the token and its pieces together: a wishlisted token with a simmed piece is not a disagreement.
  return ix.activeChars.some((c) => {
    if (ix.hasReceived(c.name, it.itemId)) return false;
    const d = raiderDemand(ix, it, c);
    if (d.sim && d.sim.rating !== 'pass' && !d.wish) return true;
    if (d.wish && d.sim?.rating === 'pass') return true;
    return false;
  });
}
