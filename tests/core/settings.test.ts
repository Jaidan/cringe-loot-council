import { expect, test } from 'vitest';
import { buildIndex, inRaid } from '../../src/core/index';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/core/settings';
import { item, snap } from './helpers';

test('old saved names carry over', () => {
  expect(mergeSettings({ raid: 'Hyjal Summit', contestedAt: 4, uncontestedAt: 1 })).toMatchObject({ raids: ['Hyjal Summit'], demandHigh: 4, demandLow: 1 });
  expect(mergeSettings({ raid: 'Old', raids: ['New'], contestedAt: 4, demandHigh: 5 })).toMatchObject({ raids: ['New'], demandHigh: 5 });
});
test('bad raid lists fall back to the default, which is never shared', () => {
  for (const raids of [[], [''], [3], 'x']) expect(mergeSettings({ raids }).raids).toEqual(DEFAULT_SETTINGS.raids);
  expect(mergeSettings(null).raids).not.toBe(DEFAULT_SETTINGS.raids);
});
test('raid scope covers every listed raid only', () => {
  const ix = buildIndex(snap({ items: [item(1), item(2, 'Cloak', { raid: "Onyxia's Lair" }), item(3, 'Pendant', { raid: 'Barrow Deeps' })] }));
  expect([1, 2, 3, 4].map((id) => inRaid(ix, ix.item(id)))).toEqual([true, true, false, false]);
});
