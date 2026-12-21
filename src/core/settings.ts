import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  raid: 'Hyjal Summit',
  raidGroupName: '',
  simNeed: 1.0, simIfFree: 0.5,
  wlTop: 1.0, wlMid: 0.75, wlLow: 0.5, wlOffspec: 0.25,
  contestedAt: 3.0, uncontestedAt: 1.5,
  weightCap: 2.0, weightFloor: 0.1,
  pos1: 1.0, pos2: 0.5, pos3: 0.25, posRest: 0.10,
  aheadAt: 1.5, behindAt: 0.5,
};

/** settings.raid may list several raids, comma-separated (e.g. "Hyjal Summit, Onyxia's Lair"), to council them together. */
export function raidsOf(settings: Pick<Settings, 'raid'>): string[] {
  return settings.raid.split(',').map((r) => r.trim()).filter(Boolean);
}

export function mergeSettings(partial: Partial<Record<string, unknown>> | null | undefined): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (!partial) return out;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = partial[key];
    if (v === undefined) continue;
    if (typeof DEFAULT_SETTINGS[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) (out as any)[key] = v;
    if (typeof DEFAULT_SETTINGS[key] === 'string' && typeof v === 'string') (out as any)[key] = v;
  }
  return out;
}
