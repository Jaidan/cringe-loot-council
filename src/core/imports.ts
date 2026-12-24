import { contentionWeight } from './fairness';
import { buildIndex, inRaid } from './index';
import { nameKey } from './names';
import type { ParsedCharacters } from './parse/tmbCharacters';
import type { ParsedSims } from './parse/lyporpSims';
import type { Character, Item, Received, SimResult, Snapshot, TmbPrio, WishlistEntry } from './types';

export interface Plan<T> { summary: string[]; errors: string[]; apply: T }

export function planLootCsv(current: Snapshot, parsed: Item[], errors: string[] = []): Plan<{ upsertItems: Item[] }> {
  const existing = new Map(current.items.map((i) => [i.itemId, i]));
  const upsertItems: Item[] = [];
  let added = 0, updated = 0, manual = 0;
  for (const p of parsed) {
    const e = existing.get(p.itemId);
    if (!e) { upsertItems.push(p); added++; continue; }
    if (e.isManual) { manual++; continue; }
    if (e.name !== p.name || e.raid !== p.raid || e.boss !== p.boss || e.quality !== p.quality) {
      upsertItems.push({ ...e, name: p.name, raid: p.raid, boss: p.boss, quality: p.quality });
      updated++;
    }
  }
  return { summary: [`${added} new items`, `${updated} items updated`, `${manual} hand-edited items left unchanged`], errors, apply: { upsertItems } };
}

export function planCharacters(current: Snapshot, parsed: ParsedCharacters): Plan<{
  characters: Character[]; wishlist: WishlistEntry[]; prios: TmbPrio[]; newReceived: Received[];
}> {
  const ix = buildIndex(current);
  const incoming = new Map(parsed.characters.map((c) => [nameKey(c.name), c]));
  const characters: Character[] = [];
  let added = 0, deactivated = 0;
  for (const c of parsed.characters) {
    const e = ix.char(c.name);
    if (!e) { characters.push(c); added++; continue; }
    characters.push({ ...e, class: c.class, tmbSpec: c.tmbSpec, simProfile: e.simProfile ?? c.simProfile, active: true });
  }
  for (const e of current.characters) {
    if (!incoming.has(nameKey(e.name)) && e.active) { characters.push({ ...e, active: false }); deactivated++; }
  }

  const have = new Set(current.received.map((r) => `${nameKey(r.character)}|${r.itemId}|${r.receivedAt}`));
  const newReceived: Received[] = [];
  let otherRaids = 0;
  for (const r of parsed.received) {
    const it = ix.item(r.itemId);
    if (!inRaid(ix, it)) { otherRaids++; continue; }
    const key = `${nameKey(r.character)}|${r.itemId}|${r.receivedAt}`;
    if (have.has(key)) continue;
    have.add(key);
    newReceived.push({ ...r, awardWeight: contentionWeight(ix, it) });
  }

  return {
    summary: [
      `${added} new characters`, `${deactivated} characters set inactive`,
      `${parsed.wishlist.length} wishlist entries (was ${current.wishlist.length})`,
      `${parsed.prios.length} TMB prios`, `${newReceived.length} new received items`,
      `${otherRaids} received items from other raids ignored`,
      `skipped ${parsed.skipped.alts} alts and ${parsed.skipped.otherGroups} characters in other raid groups`,
    ],
    errors: parsed.errors,
    apply: { characters, wishlist: parsed.wishlist, prios: parsed.prios, newReceived },
  };
}

export function planSims(current: Snapshot, parsed: ParsedSims): Plan<{ profiles: string[]; simResults: SimResult[]; itemUpdates: Item[] }> {
  const profiles = [...new Set(parsed.results.map((r) => r.simProfile))].sort();
  const byId = new Map(current.items.map((i) => [i.itemId, { ...i }]));
  const byName = new Map(current.items.map((i) => [i.name.toLowerCase(), i.itemId]));
  const changed = new Set<number>();
  let filled = 0;
  let tokens = 0;
  for (const info of parsed.itemInfo) {
    const it = byId.get(info.itemId);
    if (it && !it.isManual && (it.slot === null || it.armorType === null || it.ilvl === null)) {
      const before = JSON.stringify([it.slot, it.armorType, it.ilvl]);
      it.slot ??= info.slot; it.armorType ??= info.armorType; it.ilvl ??= info.ilvl;
      if (JSON.stringify([it.slot, it.armorType, it.ilvl]) !== before) { changed.add(it.itemId); filled++; }
    }
    if (info.token) {
      const tokenId = byName.get(info.token.toLowerCase());
      const tok = tokenId !== undefined ? byId.get(tokenId) : undefined;
      if (tok && !tok.isManual) {
        if (!(tok.tokenFor ?? []).includes(info.itemId)) {
          tok.tokenFor = [...(tok.tokenFor ?? []), info.itemId];
          changed.add(tok.itemId);
          tokens++;
        }
        if (tok.slot === null && info.slot) { tok.slot = info.slot; changed.add(tok.itemId); filled++; }
      }
    }
  }
  return {
    summary: [`${parsed.results.length} sim results for ${profiles.length} specs`, `${filled} items got slot details`, `${tokens} tier tokens mapped`],
    errors: parsed.errors,
    apply: { profiles, simResults: parsed.results, itemUpdates: [...changed].map((id) => byId.get(id)!) },
  };
}
