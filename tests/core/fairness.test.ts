import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { awardWeight, contentionWeight, fairness, orderedWithoutSlot, positionWeight, whatIf } from '../../src/core/fairness';
import { entriesFromGroups } from '../../src/core/positions';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Snapshot } from '../../src/core/types';
import { char, item, snap } from './helpers';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

function three(groups: string[][], extra: Partial<Snapshot> = {}): Snapshot {
  // A, B, C all "need" item 1 → three names → weight 1.0
  return snap({
    items: [item(1)],
    characters: [char('A', 'p'), char('B', 'p'), char('C', 'p')],
    simResults: [{ simProfile: 'p', itemId: 1, rating: 'need', gain: 10, metric: 'dps' }],
    orders: entriesFromGroups(1, groups),
    ...extra,
  });
}

describe('weights', () => {
  test('position weight averages ties', () => {
    close(positionWeight(1, 1, DEFAULT_SETTINGS), 1);
    close(positionWeight(1, 2, DEFAULT_SETTINGS), 0.75);
    close(positionWeight(3, 3, DEFAULT_SETTINGS), (0.25 + 0.1 + 0.1) / 3);
  });
  test('contention weight grows with each rival', () => {
    const names = [...'ABCDEFGHI'];
    const weight = (groups: string[][], extra: Partial<Snapshot> = {}) => contentionWeight(buildIndex(snap({ items: [item(1)], characters: names.map((n) => char(n)), orders: entriesFromGroups(1, groups), ...extra })), 1);
    close(weight([]), 0);
    close(weight([['A']]), 0);
    close(weight([['A'], ['B']]), 0.5);
    close(weight([['A', 'B'], ['C']]), 1); // tied raiders are separate rivals
    close(weight(names.map((n) => [n])), 4);
    close(weight([['A'], ['B'], ['C']], { received: [{ character: 'A', itemId: 1, receivedAt: 'x', awardWeight: 1 }] }), 0.5);
    close(weight([['A'], ['B'], ['C']], { characters: [char('A'), char('B'), char('C', null, { active: false })] }), 0.5);
  });
  test('award weight has a floor', () => {
    close(awardWeight(buildIndex(three([])), 1), 0.1);
    close(awardWeight(buildIndex(three([['A']])), 1), 0.1);
    close(awardWeight(buildIndex(three([['A'], ['B'], ['C']])), 1), 1);
  });
});

describe('fairness', () => {
  test('scores, average and outliers', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']])));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x]));
    close(by.A!.score, 1); close(by.B!.score, 0.5); close(by.C!.score, 0.25);
    close(r.average, 1.75 / 3);
    expect(r.ahead).toEqual(['A']);
    expect(r.behind).toEqual(['C']);
    expect(by.A!).toMatchObject({ firsts: 1, seconds: 0, top3: 1, wants: 1, received: 0, shared: 1 });
  });
  test('ties share weight', () => {
    const r = fairness(buildIndex(three([['A', 'B'], ['C']])));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 0.75); close(by.B!, 0.75); close(by.C!, 0.25);
  });
  test('received counts pos1 x awardWeight and the order moves up', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']], { received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1.2 }] })));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 1.2);
    close(by.B!, 0.5);  // two names left → weight 0.5, B is effective #1
    close(by.C!, 0.25);
  });
  test('received loot from another raid does not change fairness', () => {
    const plain = fairness(buildIndex(three([['A'], ['B'], ['C']])));
    const withOnyxia = fairness(buildIndex(three([['A'], ['B'], ['C']], {
      items: [item(1), item(2, 'Onyxia Cloak', { raid: 'Onyxia' })],
      received: [{ character: 'A', itemId: 2, receivedAt: '2026-12-12', awardWeight: 1.5 }],
    })));
    expect(withOnyxia.raiders).toEqual(plain.raiders);
    expect(withOnyxia.raiders.every((r) => r.received === 0)).toBe(true);
  });
  test('a one-name order shows as #1 but is worth nothing', () => {
    const a = fairness(buildIndex(three([['A']]))).raiders.find((x) => x.name === 'A')!;
    expect(a).toMatchObject({ score: 0, firsts: 1, top3: 1, shared: 0 });
    expect(a.positions).toHaveLength(1);
  });
  test('two items for one slot count once', () => {
    const s = snap({
      items: [item(1, 'Staff', { slot: 'Two-hand staff' }), item(2, 'Sword', { slot: 'Main-hand sword' })], characters: [char('A'), char('B'), char('C')],
      orders: [...entriesFromGroups(1, [['A'], ['B'], ['C']]), ...entriesFromGroups(2, [['A'], ['B']])],
    });
    const a = fairness(buildIndex(s)).raiders.find((x) => x.name === 'A')!;
    close(a.score, 1);
    expect(a).toMatchObject({ firsts: 2, shared: 2 });
    expect(a.positions.map((p) => [p.itemId, p.counted])).toEqual([[1, true], [2, false]]);
  });
  test('a planned item adds only what it is worth beyond a received item in its slot', () => {
    const neck = { slot: 'Neck' };
    const s = snap({
      items: [item(1, 'Received', neck), item(2, 'Better', neck), item(3, 'Worse', neck)], characters: [char('A'), char('B'), char('C')],
      received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 0.75 }],
      orders: [...entriesFromGroups(2, [['A'], ['B'], ['C']]), ...entriesFromGroups(3, [['B'], ['A'], ['C']])],
    });
    const a = fairness(buildIndex(s)).raiders.find((x) => x.name === 'A')!;
    close(a.score, 1); // 0.75 received, plus 0.25 of the better item's 1.0; the worse item's 0.5 adds nothing
    expect(a.positions.map((p) => [p.itemId, p.counted])).toEqual([[2, true], [3, false]]);
  });
  test('orderedWithoutSlot lists in-raid items with an order and no slot', () => {
    const ix = buildIndex(snap({ items: [item(1), item(2, 'Ring', { slot: 'Finger' }), item(3), item(4, 'Other', { raid: 'Barrow Deeps' })], characters: [char('A')], orders: [1, 2, 4].flatMap((id) => entriesFromGroups(id, [['A']])) }));
    expect(orderedWithoutSlot(ix).map((i) => i.itemId)).toEqual([1]);
  });
  test('whatIf: a new name raises the weight for everyone on the item', () => {
    const s = three([['A'], ['B']]);
    expect(whatIf(s, 1, [['A'], ['B'], ['C']]).map((d) => [d.name, d.before, d.after])).toEqual([['A', 0.5, 1], ['B', 0.25, 0.5], ['C', 0, 0.25]]);
  });
  test('whatIf reports changed raiders only', () => {
    const s = three([['A'], ['B'], ['C']]);
    const d = whatIf(s, 1, [['C'], ['B'], ['A']]);
    expect(d.map((x) => x.name).sort()).toEqual(['A', 'C']);
    const c = d.find((x) => x.name === 'C')!;
    close(c.before, 0.25); close(c.after, 1);
  });
});
