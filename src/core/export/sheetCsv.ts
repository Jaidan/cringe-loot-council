import { inRaid, type Index } from '../index';
import { toCsv } from '../parse/csv';
import { effectiveOrder, nameCount } from '../positions';

function raidItems(ix: Index) {
  return ix.snapshot.items
    .filter((i) => inRaid(ix, i))
    .sort((a, b) => a.boss.localeCompare(b.boss) || a.name.localeCompare(b.name));
}

export function itemsCsv(ix: Index): string {
  return toCsv([['Boss', 'Item', 'Names'], ...raidItems(ix).map((i) => [i.boss, i.name, String(nameCount(ix, i.itemId))])]);
}

export function priorityCsv(ix: Index): string {
  const rows = [['Item', 'Order']];
  for (const it of raidItems(ix)) {
    const order = effectiveOrder(ix, it.itemId);
    if (order.length) rows.push([it.name, ...order.map((g) => g.characters.join('|'))]);
  }
  return toCsv(rows);
}
