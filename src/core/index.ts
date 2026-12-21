import { nameKey } from './names';
import { raidsOf } from './settings';
import type { Character, Decision, Item, OrderEntry, Received, SimResult, Snapshot, TmbPrio, WishlistEntry } from './types';

export interface Index {
  snapshot: Snapshot;
  item(id: number): Item | undefined;
  char(name: string): Character | undefined;
  activeChars: Character[];
  sim(profile: string, itemId: number): SimResult | undefined;
  wish(character: string, itemId: number): WishlistEntry | undefined;
  hasReceived(character: string, itemId: number): boolean;
  receivedOf(character: string): Received[];
  decision(itemId: number): Decision | undefined;
  orderOf(itemId: number): OrderEntry[];
  tmbPriosOf(itemId: number): TmbPrio[];
}

/** Covers the raid(s) in settings.raid (comma-separated); items from other raids stay in the snapshot but are out of scope. */
export function inRaid(ix: Index, item: Item | undefined): item is Item {
  return !!item && raidsOf(ix.snapshot.settings).includes(item.raid);
}

export function buildIndex(s: Snapshot): Index {
  const items = new Map(s.items.map((i) => [i.itemId, i]));
  const chars = new Map(s.characters.map((c) => [nameKey(c.name), c]));
  const sims = new Map(s.simResults.map((r) => [`${r.simProfile}|${r.itemId}`, r]));
  const wishes = new Map<string, WishlistEntry>();
  for (const w of s.wishlist) {
    const k = `${nameKey(w.character)}|${w.itemId}`;
    const prev = wishes.get(k);
    if (!prev || w.rank < prev.rank) wishes.set(k, w); // best rank wins if listed twice
  }
  const received = new Set(s.received.map((r) => `${nameKey(r.character)}|${r.itemId}`));
  const receivedBy = new Map<string, Received[]>();
  for (const r of s.received) {
    const k = nameKey(r.character);
    receivedBy.set(k, [...(receivedBy.get(k) ?? []), r]);
  }
  const decisions = new Map(s.decisions.map((d) => [d.itemId, d]));
  const orders = new Map<number, OrderEntry[]>();
  for (const o of s.orders) orders.set(o.itemId, [...(orders.get(o.itemId) ?? []), o]);
  const prios = new Map<number, TmbPrio[]>();
  for (const p of s.tmbPrios) prios.set(p.itemId, [...(prios.get(p.itemId) ?? []), p]);

  return {
    snapshot: s,
    item: (id) => items.get(id),
    char: (n) => chars.get(nameKey(n)),
    activeChars: s.characters.filter((c) => c.active),
    sim: (p, id) => sims.get(`${p}|${id}`),
    wish: (c, id) => wishes.get(`${nameKey(c)}|${id}`),
    hasReceived: (c, id) => received.has(`${nameKey(c)}|${id}`),
    receivedOf: (c) => receivedBy.get(nameKey(c)) ?? [],
    decision: (id) => decisions.get(id),
    orderOf: (id) => orders.get(id) ?? [],
    tmbPriosOf: (id) => prios.get(id) ?? [],
  };
}
