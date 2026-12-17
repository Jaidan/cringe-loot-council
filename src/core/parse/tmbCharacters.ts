import { guessSimProfile } from '../specMap';
import type { Character, TmbPrio, WishlistEntry } from '../types';
import { ImportError, rejectHtml } from './errors';

export interface ParsedReceived { character: string; itemId: number; receivedAt: string }
export interface ParsedCharacters {
  characters: Character[];
  wishlist: WishlistEntry[];
  prios: TmbPrio[];
  received: ParsedReceived[];
  skipped: { alts: number; otherGroups: number };
  errors: string[];
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1';

export function parseTmbCharacters(text: string, raidGroupName: string): ParsedCharacters {
  rejectHtml(text, "TMB's characters-with-items JSON export");
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ImportError("Expected TMB's characters-with-items JSON export (file is not valid JSON)."); }
  if (!Array.isArray(data)) throw new ImportError("Expected TMB's characters-with-items JSON export (a list of characters).");

  const out: ParsedCharacters = { characters: [], wishlist: [], prios: [], received: [], skipped: { alts: 0, otherGroups: 0 }, errors: [] };
  const group = raidGroupName.trim().toLowerCase();

  data.forEach((c: any, i: number) => {
    if (!c || typeof c.name !== 'string' || typeof c.class !== 'string') { out.errors.push(`character ${i + 1}: missing name or class`); return; }
    if (truthy(c.is_alt)) { out.skipped.alts++; return; }
    if (group && String(c.raid_group_name ?? '').trim().toLowerCase() !== group) { out.skipped.otherGroups++; return; }
    const name: string = c.name;
    const spec: string | null = typeof c.spec === 'string' && c.spec ? c.spec : null;
    out.characters.push({ name, class: c.class.toLowerCase(), tmbSpec: spec, simProfile: guessSimProfile(c.class, spec), active: true });
    for (const w of c.wishlist ?? []) {
      if (truthy(w?.pivot?.is_received)) continue;
      const itemId = Number(w?.item_id), rank = Number(w?.pivot?.order);
      if (!itemId || !rank) { out.errors.push(`${name}: bad wishlist entry`); continue; }
      out.wishlist.push({ character: name, itemId, rank, isOffspec: truthy(w.pivot.is_offspec) });
    }
    for (const p of c.prios ?? []) {
      const itemId = Number(p?.item_id), rank = Number(p?.pivot?.order);
      if (!itemId || !rank) { out.errors.push(`${name}: bad prio entry`); continue; }
      out.prios.push({ character: name, itemId, rank, isReceived: truthy(p.pivot.is_received) });
    }
    for (const r of c.received ?? []) {
      const itemId = Number(r?.item_id), at = String(r?.pivot?.received_at ?? '');
      if (!itemId || !/^\d{4}-\d{2}-\d{2}/.test(at)) { out.errors.push(`${name}: bad received entry`); continue; }
      out.received.push({ character: name, itemId, receivedAt: at.slice(0, 10) });
    }
  });
  return out;
}
