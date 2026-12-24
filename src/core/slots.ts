/** One item competing for a gear slot: a planned loot-order position, or an item already received (position 0). */
export interface SlotEntry { itemId: number; slot: string | null; value: number; received: boolean; position: number }

/** Slot names as the sim pages word them, offered when a slot is typed by hand. */
export const KNOWN_SLOTS = ['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Finger', 'Trinket', 'Two-hand', 'One-hand', 'Main-hand', 'Off-hand', 'Ranged / relic'];

type Hand = 'two' | 'one' | 'main' | 'off';
const EPS = 1e-9;
const TWO_PER_RAIDER = new Set(['finger', 'trinket']);

const norm = (slot: string | null) => (slot ?? '').toLowerCase().replace(/[\s-]+/g, '');
export const hasSlot = (slot: string | null) => norm(slot) !== '';

function hand(key: string): Hand | null {
  if (key.startsWith('heldinoffhand') || key.startsWith('shield')) return 'off';
  return key.startsWith('twohand') ? 'two' : key.startsWith('onehand') ? 'one' : key.startsWith('mainhand') ? 'main' : key.startsWith('offhand') ? 'off' : null;
}

const sum = (set: SlotEntry[]) => set.reduce((t, e) => t + e.value, 0);
const receivedIn = (set: SlotEntry[]) => set.filter((e) => e.received).length;

/** Compares two same-length lists of numbers after sorting each ascending. */
function compareSorted(a: number[], b: number[]): number {
  const y = [...b].sort((m, n) => m - n);
  return [...a].sort((m, n) => m - n).reduce((diff, v, i) => diff || v - y[i]!, 0);
}

/** Negative when `a` is the better set: value, then more received, then more items, then better positions, then lower item ids. */
function compareSets(a: SlotEntry[], b: SlotEntry[]): number {
  const dv = sum(b) - sum(a);
  if (Math.abs(dv) > EPS) return dv;
  return receivedIn(b) - receivedIn(a) || b.length - a.length ||
    compareSorted(a.map((e) => e.position), b.map((e) => e.position)) ||
    compareSorted(a.map((e) => e.itemId), b.map((e) => e.itemId));
}

function wearableSets(key: string, entries: SlotEntry[]): SlotEntry[][] {
  const sets = entries.map((e) => [e]);
  const weapon = hand(key) !== null;
  if (!weapon && !TWO_PER_RAIDER.has(key)) return sets;
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i]!, b = entries[j]!;
    if (a.itemId === b.itemId) continue;
    if (weapon) {
      const x = hand(norm(a.slot)), y = hand(norm(b.slot));
      if (x === 'two' || y === 'two' || (x === y && x !== 'one')) continue;
    }
    sets.push([a, b]);
  }
  return sets;
}

/** The entries that count toward fairness: per slot group the best wearable set, but never less than what was received there. */
export function countedEntries(entries: SlotEntry[]): Set<SlotEntry> {
  const groups = new Map<string, SlotEntry[]>();
  for (const e of entries) {
    const n = norm(e.slot);
    const key = n === '' ? `item:${e.itemId}` : hand(n) ? 'onehand' : n; // all weapons share one group
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out = new Set<SlotEntry>();
  for (const [key, group] of groups) {
    const best = wearableSets(key, group).sort(compareSets)[0]!;
    const received = group.filter((e) => e.received);
    const over = sum(received) - sum(best);
    const useReceived = over > EPS || (over >= -EPS && received.length > receivedIn(best));
    for (const e of useReceived ? received : best) out.add(e);
  }
  return out;
}
