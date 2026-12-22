import { nameKey } from '../../core/names';
import { effectiveOrder, expandEntry } from '../../core/positions';
import type { Index } from '../../core/index';
import type { OrderGroups } from '../../core/types';

export type RaiderState = 'live' | 'received' | 'inactive';

/** Effective position (received/inactive skipped, re-ranked) per raider, keyed by nameKey. */
export function effectivePositions(ix: Index, itemId: number, groups: OrderGroups): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of effectiveOrder(ix, itemId, groups)) for (const n of g.characters) out.set(nameKey(n), g.position);
  return out;
}

/** Number shown on a row: the position of its live raiders, or null when none are live. */
export function rowPosition(ix: Index, group: string[], positions: Map<string, number>): number | null {
  for (const n of group.flatMap((e) => expandEntry(ix, e))) {
    const p = positions.get(nameKey(n));
    if (p !== undefined) return p;
  }
  return null;
}

export function raiderState(ix: Index, itemId: number, name: string): RaiderState {
  if (ix.hasReceived(name, itemId)) return 'received';
  const c = ix.char(name);
  return c && !c.active ? 'inactive' : 'live';
}

export const sameOrder = (a: OrderGroups, b: OrderGroups) => JSON.stringify(a) === JSON.stringify(b);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-12" -> "Dec 12", without going through Date so the timezone cannot shift the day. */
export function shortDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`;
}
