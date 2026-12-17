import type { Index } from '../index';
import { toCsv } from '../parse/csv';
import { effectiveOrder } from '../positions';
import { effectiveContested } from '../score';

function raidItems(ix: Index) {
  return ix.snapshot.items
    .filter((i) => i.raid === ix.snapshot.settings.raid)
    .sort((a, b) => a.boss.localeCompare(b.boss) || a.name.localeCompare(b.name));
}

export function itemsCsv(ix: Index): string {
  return toCsv([['Boss', 'Item', 'Highly Contested'], ...raidItems(ix).map((i) => [i.boss, i.name, effectiveContested(ix, i) ? 'TRUE' : 'FALSE'])]);
}

export function priorityCsv(ix: Index): string {
  const rows = [['Item', 'Order']];
  for (const it of raidItems(ix)) {
    if (!effectiveContested(ix, it)) continue;
    const order = effectiveOrder(ix, it.itemId);
    if (order.length) rows.push([it.name, ...order.map((g) => g.characters.join('|'))]);
  }
  return toCsv(rows);
}
