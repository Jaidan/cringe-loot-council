import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Character, Item, Snapshot } from '../../src/core/types';

export function item(itemId: number, name = `Item ${itemId}`, extra: Partial<Item> = {}): Item {
  return { itemId, name, raid: 'Hyjal Summit', boss: 'Bandalar', slot: null, armorType: null, ilvl: null, quality: 'epic', tokenFor: null, isManual: false, ...extra };
}
export function char(name: string, simProfile: string | null = null, extra: Partial<Character> = {}): Character {
  return { name, class: 'warrior', tmbSpec: null, simProfile, active: true, ...extra };
}
export function snap(partial: Partial<Snapshot> = {}): Snapshot {
  return {
    items: [], characters: [], simResults: [], wishlist: [], received: [], decisions: [], orders: [],
    tmbPrios: [], ticks: [], settings: { ...DEFAULT_SETTINGS }, settingsVersion: 0, ...partial,
  };
}
