import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { contentionWeight, fairness, positionWeight, whatIf } from '../../src/core/fairness';
import { entriesFromGroups } from '../../src/core/positions';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Snapshot } from '../../src/core/types';
import { char, item, snap } from './helpers';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

function three(groups: string[][], extra: Partial<Snapshot> = {}): Snapshot {
  // A, B, C all "need" item 1 → score 3 → contention weight 1.0 → auto-contested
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
  test('contention weight is clamped', () => {
    const ix = buildIndex(three([['A']]));
    close(contentionWeight(ix, ix.item(1)!), 1);
    const empty = buildIndex(snap({ items: [item(2)] }));
    close(contentionWeight(empty, empty.item(2)!), 0.1);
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
    expect(by.A!).toMatchObject({ firsts: 1, seconds: 0, top3: 1, wants: 1, received: 0 });
  });
  test('ties share weight', () => {
    const r = fairness(buildIndex(three([['A', 'B'], ['C']])));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 0.75); close(by.B!, 0.75); close(by.C!, 0.25);
  });
  test('received counts pos1 x awardWeight and the order moves up', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']], {
      received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1.2 }],
      decisions: [{ itemId: 1, contested: 'yes', note: null, version: 1 }],
    })));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 1.2);
    close(by.B!, 2 / 3);       // score now 2 (A received) → weight 2/3, B is effective #1
    close(by.C!, (2 / 3) * 0.5);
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
  test('uncontested items do not count positions', () => {
    const r = fairness(buildIndex(three([['A']], { decisions: [{ itemId: 1, contested: 'no', note: null, version: 1 }] })));
    expect(r.raiders.every((x) => x.score === 0)).toBe(true);
  });
  test('whatIf reports changed raiders only', () => {
    const s = three([['A'], ['B'], ['C']]);
    const d = whatIf(s, 1, [['C'], ['B'], ['A']]);
    expect(d.map((x) => x.name).sort()).toEqual(['A', 'C']);
    const c = d.find((x) => x.name === 'C')!;
    close(c.before, 0.25); close(c.after, 1);
  });
});
