import { inRaid, type Index } from '../index';
import { effectiveOrder } from '../positions';
import { effectiveContested } from '../score';

export function gargulExport(ix: Index): string {
  const lines: string[] = [];
  for (const it of [...ix.snapshot.items].sort((a, b) => a.itemId - b.itemId)) {
    if (!inRaid(ix, it) || !effectiveContested(ix, it)) continue;
    const order = effectiveOrder(ix, it.itemId);
    if (order.length === 0) continue;
    lines.push([String(it.itemId), ...order.map((g) => g.characters.join('|'))].join(','));
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}
