import { expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { effectiveOrder, entriesFromGroups, groupsFromEntries } from '../../src/core/positions';
import { char, item, snap } from './helpers';

test('competition ranking round-trip', () => {
  const e = entriesFromGroups(7, [['A', 'B'], ['C'], ['D']]);
  expect(e.map((x) => [x.character, x.position])).toEqual([['A', 1], ['B', 1], ['C', 3], ['D', 4]]);
  expect(groupsFromEntries(e)).toEqual([['A', 'B'], ['C'], ['D']]);
});

test('effective order skips received, inactive and unknown raiders', () => {
  const ix = buildIndex(snap({
    items: [item(1)],
    characters: [char('A'), char('B'), char('C', null, { active: false }), char('D')],
    orders: entriesFromGroups(1, [['A'], ['B', 'C'], ['Ghost'], ['D']]),
    received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
  }));
  expect(effectiveOrder(ix, 1)).toEqual([{ position: 1, characters: ['B'] }, { position: 2, characters: ['D'] }]);
});
