import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  raids: ['Hyjal Summit', "Onyxia's Lair"],
  raidGroupName: '',
  simNeed: 1.0, simIfFree: 0.5,
  wlTop: 1.0, wlMid: 0.75, wlLow: 0.5, wlOffspec: 0.25,
  demandHigh: 3.0, demandLow: 1.5,
  weightCap: 2.0, weightFloor: 0.1,
  pos1: 1.0, pos2: 0.5, pos3: 0.25, posRest: 0.10,
  aheadAt: 1.5, behindAt: 0.5,
};

/** Settings saved before 2026-12-21 use these names. */
const RENAMED: Partial<Record<keyof Settings, string>> = { demandHigh: 'contestedAt', demandLow: 'uncontestedAt' };

export const isRaidList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every((r) => typeof r === 'string' && r.trim() !== '');

export function mergeSettings(partial: Partial<Record<string, unknown>> | null | undefined): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, raids: [...DEFAULT_SETTINGS.raids] };
  if (!partial) return out;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (key === 'raids') {
      const v = partial.raids ?? (partial.raid === undefined ? undefined : [partial.raid]);
      if (isRaidList(v)) out.raids = [...v];
      continue;
    }
    const v = partial[key] ?? partial[RENAMED[key] ?? key];
    if (typeof DEFAULT_SETTINGS[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) (out as any)[key] = v;
    if (typeof DEFAULT_SETTINGS[key] === 'string' && typeof v === 'string') (out as any)[key] = v;
  }
  return out;
}
