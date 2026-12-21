import { describe, expect, test } from 'vitest';
import { buildIndex, inRaid } from '../../src/core/index';
import { mergeSettings, raidsOf, DEFAULT_SETTINGS } from '../../src/core/settings';
import { char, item, snap } from './helpers';

describe('mergeSettings', () => {
  test('fills defaults and ignores junk', () => {
    const s = mergeSettings({ pos2: 0.6, bogus: 1, simNeed: 'x' });
    expect(s.pos2).toBe(0.6);
    expect(s.simNeed).toBe(DEFAULT_SETTINGS.simNeed);
    expect((s as any).bogus).toBeUndefined();
  });
});

describe('buildIndex', () => {
  test('looks up by case-insensitive name', () => {
    const ix = buildIndex(snap({
      items: [item(1)],
      characters: [char('Velgah', 'mage-fire')],
      simResults: [{ simProfile: 'mage-fire', itemId: 1, rating: 'need', gain: 12, metric: 'dps' }],
      wishlist: [{ character: 'velgah', itemId: 1, rank: 2, isOffspec: false }],
      received: [{ character: 'VELGAH', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
    }));
    expect(ix.sim('mage-fire', 1)?.gain).toBe(12);
    expect(ix.wish('Velgah', 1)?.rank).toBe(2);
    expect(ix.hasReceived('velgah', 1)).toBe(true);
    expect(ix.char('VELGAH')?.name).toBe('Velgah');
    expect(ix.item(1)?.name).toBe('Item 1');
  });
});

describe('raid scope', () => {
  test('one raid by default', () => {
    const ix = buildIndex(snap({ items: [item(1), item(2, 'Ony', { raid: "Onyxia's Lair" })] }));
    expect(inRaid(ix, ix.item(1))).toBe(true);
    expect(inRaid(ix, ix.item(2))).toBe(false);
  });
  test('comma-separated raids are councilled together', () => {
    const s = snap({ items: [item(1), item(2, 'Ony', { raid: "Onyxia's Lair" }), item(3, 'BD', { raid: 'Barrow Deeps' })] });
    s.settings = { ...s.settings, raid: " Hyjal Summit ,Onyxia's Lair, " };
    expect(raidsOf(s.settings)).toEqual(['Hyjal Summit', "Onyxia's Lair"]);
    const ix = buildIndex(s);
    expect([1, 2, 3].map((id) => inRaid(ix, ix.item(id)))).toEqual([true, true, false]);
  });
});
