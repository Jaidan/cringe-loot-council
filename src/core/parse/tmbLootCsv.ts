import type { Item } from '../types';
import { parseCsv } from './csv';
import { ImportError, rejectHtml } from './errors';

export const TMB_LOOT_HEADER = ['instance_name', 'source_name', 'item_name', 'item_quality', 'item_id', 'url'];

export function parseTmbLootCsv(text: string): { items: Item[]; errors: string[] } {
  rejectHtml(text, 'the TMB loot CSV');
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const header = rows[0]?.map((h) => h.trim());
  if (!header || TMB_LOOT_HEADER.some((h, i) => header[i] !== h)) {
    throw new ImportError(`Expected the TMB loot CSV header: ${TMB_LOOT_HEADER.join(',')}`);
  }
  const items: Item[] = [];
  const errors: string[] = [];
  rows.slice(1).forEach((r, i) => {
    if (r.length === 1 && r[0] === '') return; // blank line
    const [raid, boss, name, quality, id] = r;
    const itemId = Number(id);
    if (!raid || !boss || !name || !Number.isInteger(itemId) || itemId <= 0) {
      errors.push(`row ${i + 2}: missing field or bad item_id "${id ?? ''}"`);
      return;
    }
    items.push({ itemId, name, raid, boss, slot: null, armorType: null, ilvl: null, quality: quality || null, tokenFor: null, isManual: false });
  });
  return { items, errors };
}
