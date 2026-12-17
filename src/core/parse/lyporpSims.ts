import type { Metric, Rating, SimResult } from '../types';
import { ImportError } from './errors';

export interface SimItemInfo {
  itemId: number; name: string; slot: string | null; armorType: string | null; ilvl: number | null;
  token: string | null; boss: string | null; raid: string | null;
}
export interface ParsedSims { results: SimResult[]; itemInfo: SimItemInfo[]; errors: string[] }

const CHIP: Record<string, Rating> = { need: 'need', maybe: 'if_free', pass: 'pass' };
// Crafted pieces ("Craft it", "With Seed Pod") are not raid drops, so there is nothing to council. Skip them silently.
const NOT_A_DROP = new Set(['craft', 'pod']);

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();
}

function parseSource(src: string): Pick<SimItemInfo, 'token' | 'boss' | 'raid'> {
  const parts = src.split(' · ').map((p) => p.trim()).filter(Boolean);
  let token: string | null = null;
  if (parts[0]?.endsWith(' token')) token = parts.shift()!.slice(0, -' token'.length);
  const raid = parts.length >= 1 ? parts[parts.length - 1]! : null;
  const boss = parts.length >= 2 ? parts[parts.length - 2]! : null;
  return { token, boss, raid };
}

function parseSlot(b: string): Pick<SimItemInfo, 'slot' | 'armorType'> {
  const [slot, armor] = b.split(' · ').map((x) => x.trim());
  return { slot: slot || null, armorType: armor || null };
}

export function parseLyporpHtml(html: string, simProfile: string): ParsedSims {
  const metricMatch = /class="ls-big">\s*[+-]?[\d.]+\s*(DPS|TPS)/.exec(html);
  const metric: Metric = metricMatch?.[1] === 'TPS' ? 'tps' : 'dps';
  const blocks = html.split('<details class="ls-item">').slice(1).map((b) => b.split('</details>')[0]!);
  if (blocks.length === 0) throw new ImportError(`The ${simProfile} page has no simmed items. Has the loot-sims page layout changed?`);

  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  if (!metricMatch) out.errors.push(`${simProfile}: could not read the DPS/TPS metric, assuming dps`);
  const seen = new Set<number>();
  blocks.forEach((b, i) => {
    const id = Number(/item=(\d+)/.exec(b)?.[1]);
    const name = /<span class="ls-name">([^<]*)<\/span>/.exec(b)?.[1];
    const gain = Number(/<span class="ls-d[^"]*">\s*([+-]?[\d.]+)/.exec(b)?.[1]);
    const chip = /ls-chip ls-(\w+)/.exec(b)?.[1];
    if (chip && NOT_A_DROP.has(chip)) return;
    const rating = chip ? CHIP[chip] : undefined;
    if (!id || !name || !rating || !Number.isFinite(gain)) { out.errors.push(`${simProfile}: item block ${i + 1} could not be read`); return; }
    if (seen.has(id)) return;
    seen.add(id);
    const src = decode(/<span class="ls-src">([^<]*)<\/span>/.exec(b)?.[1] ?? '');
    const slotText = decode(/<div class="ls-det"><p><b>([^<]*)<\/b>/.exec(b)?.[1] ?? '');
    const ilvl = Number(/item level (\d+)/.exec(b)?.[1]) || null;
    out.results.push({ simProfile, itemId: id, rating, gain, metric });
    out.itemInfo.push({ itemId: id, name: decode(name), ...parseSlot(slotText), ilvl, ...parseSource(src) });
  });
  return out;
}

export function parseLyporpJson(text: string): ParsedSims {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new ImportError('Expected the loot-sims JSON export (file is not valid JSON).'); }
  if (!data || typeof data.profiles !== 'object' || data.profiles === null || Array.isArray(data.profiles)) throw new ImportError('Expected the loot-sims JSON export with a "profiles" object.');
  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  const infoSeen = new Set<number>();
  for (const [simProfile, p] of Object.entries<any>(data.profiles)) {
    const metric: Metric = p?.metric === 'tps' ? 'tps' : 'dps';
    for (const it of p?.items ?? []) {
      const rating = (['need', 'if_free', 'pass'] as const).find((r) => r === it?.rating);
      if (!Number.isInteger(it?.itemId) || !rating || typeof it.gain !== 'number') { out.errors.push(`${simProfile}: bad item entry`); continue; }
      out.results.push({ simProfile, itemId: it.itemId, rating, gain: it.gain, metric });
      if (!infoSeen.has(it.itemId)) {
        infoSeen.add(it.itemId);
        out.itemInfo.push({ itemId: it.itemId, name: String(it.name ?? ''), slot: it.slot ?? null, armorType: it.armorType ?? null, ilvl: it.ilvl ?? null, token: it.token ?? null, boss: it.boss ?? null, raid: it.raid ?? null });
      }
    }
  }
  return out;
}
