import { expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { effectivePositions, raiderState, rowPosition, sameOrder, shortDate } from '../../src/web/lib/orderView';
import { char, item, snap } from './helpers';

const ix = buildIndex(snap({
  items: [item(1)],
  characters: [char('A'), char('B'), char('C', null, { active: false }), char('D'), char('E')],
  received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
}));
const groups = [['A'], ['C'], ['B', 'E'], ['D']];

test('row positions skip received and inactive raiders and re-rank', () => {
  const pos = effectivePositions(ix, 1, groups);
  expect(groups.map((g) => rowPosition(ix, g, pos))).toEqual([null, null, 1, 3]);
});

test('a tie with a dead raider takes the live raider position', () => {
  const pos = effectivePositions(ix, 1, [['A', 'B'], ['D']]);
  expect(rowPosition(ix, ['A', 'B'], pos)).toBe(1);
  expect(rowPosition(ix, ['D'], pos)).toBe(2);
});

test('raider state', () => {
  expect(raiderState(ix, 1, 'A')).toBe('received');
  expect(raiderState(ix, 1, 'C')).toBe('inactive');
  expect(raiderState(ix, 1, 'B')).toBe('live');
});

test('sameOrder and shortDate', () => {
  expect(sameOrder([['A']], [['A']])).toBe(true);
  expect(sameOrder([['A'], ['B']], [['B'], ['A']])).toBe(false);
  expect(shortDate('2026-12-12')).toBe('Dec 12');
  expect(shortDate('2026-01-05')).toBe('Jan 5');
  expect(shortDate('weird')).toBe('weird');
});

test('a class row takes the position of its live raiders', () => {
  const cx = buildIndex(snap({ items: [item(1)], characters: [char('Ana', null, { class: 'priest' }), char('W1'), char('W2')] }));
  const g = [['Ana'], ['@warrior']];
  const pos = effectivePositions(cx, 1, g);
  expect(g.map((r) => rowPosition(cx, r, pos))).toEqual([1, 2]);
});
