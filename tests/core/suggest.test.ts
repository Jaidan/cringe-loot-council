import { expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { entriesFromGroups } from '../../src/core/positions';
import { suggestOrder } from '../../src/core/suggest';
import { char, item, snap } from './helpers';

test('orders by demand, then fairness, then gain', () => {
  const ix = buildIndex(snap({
    items: [item(1), item(2)],
    characters: [char('A', 'p'), char('B', 'q'), char('C', null), char('D', 'p')],
    simResults: [
      { simProfile: 'p', itemId: 1, rating: 'need', gain: 5, metric: 'dps' },
      { simProfile: 'q', itemId: 1, rating: 'need', gain: 9, metric: 'dps' },
      { simProfile: 'p', itemId: 2, rating: 'need', gain: 1, metric: 'dps' },
      { simProfile: 'q', itemId: 2, rating: 'need', gain: 1, metric: 'dps' },
    ],
    wishlist: [{ character: 'C', itemId: 1, rank: 8, isOffspec: false }, { character: 'C', itemId: 2, rank: 1, isOffspec: false }],
    decisions: [{ itemId: 2, contested: 'yes', note: null, version: 1 }],
    orders: entriesFromGroups(2, [['A']]),     // A already #1 on item 2, so A is "ahead" of D
    received: [],
  }));
  // demand on item 1: A 1, B 1, D 1, C 0.75. A and D share profile p (gain 5); B gain 9.
  // fairness: A has value from item 2; B and D have 0 → B, D before A; B before D on gain.
  expect(suggestOrder(ix, 1)).toEqual([['B'], ['D'], ['A'], ['C']]);
});
