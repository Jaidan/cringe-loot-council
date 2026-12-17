import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { mergeSettings, DEFAULT_SETTINGS } from '../../src/core/settings';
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
