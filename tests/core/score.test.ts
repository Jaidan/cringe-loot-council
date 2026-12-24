import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { demandScore, needsDiscussion, raiderDemand, wants } from '../../src/core/score';
import type { SimResult, WishlistEntry } from '../../src/core/types';
import { char, item, snap } from './helpers';

const sim = (p: string, itemId: number, rating: SimResult['rating'], gain = 10): SimResult => ({ simProfile: p, itemId, rating, gain, metric: 'dps' });
const wl = (character: string, itemId: number, rank: number, isOffspec = false): WishlistEntry => ({ character, itemId, rank, isOffspec });

describe('raiderDemand', () => {
  const base = { items: [item(1)], characters: [char('A', 'p'), char('B', 'p'), char('C', null), char('D', null)] };
  test('max of sim and wishlist weights', () => {
    const ix = buildIndex(snap({ ...base, simResults: [sim('p', 1, 'if_free')], wishlist: [wl('A', 1, 2), wl('C', 1, 5), wl('D', 1, 12)] }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('A')!).demand).toBe(1.0);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('B')!).demand).toBe(0.5);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('C')!).demand).toBe(0.75);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('D')!).demand).toBe(0.5);
  });
  test('off-spec ignores rank', () => {
    const ix = buildIndex(snap({ ...base, wishlist: [wl('C', 1, 1, true)] }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('C')!).demand).toBe(0.25);
  });
  test('received and inactive raiders add nothing', () => {
    const ix = buildIndex(snap({
      items: [item(1)], characters: [char('A', 'p'), char('B', 'p', { active: false })], simResults: [sim('p', 1, 'need')],
      received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
    }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('A')!).demand).toBe(0);
    expect(demandScore(ix, ix.item(1)!)).toBe(0);
  });
  test('token demand is the max over its pieces', () => {
    const ix = buildIndex(snap({
      items: [item(100, 'Token', { tokenFor: [11, 12] })], characters: [char('A', 'warrior-fury')],
      simResults: [sim('warrior-fury', 11, 'if_free'), sim('warrior-fury', 12, 'need')],
    }));
    const d = raiderDemand(ix, ix.item(100)!, ix.char('A')!);
    expect(d.demand).toBe(1.0);
    expect(d.sim?.itemId).toBe(12);
  });
});

test('demand score sums over raiders', () => {
  const ix = buildIndex(snap({ items: [item(1), item(2)], characters: ['A', 'B', 'C'].map((n) => char(n, 'p')), simResults: [sim('p', 1, 'need'), sim('p', 2, 'if_free')] }));
  expect([1, 2].map((id) => demandScore(ix, ix.item(id)!))).toEqual([3, 1.5]);
});

describe('needsDiscussion and wants', () => {
  test('flags sim/wishlist disagreement both ways', () => {
    const ix = buildIndex(snap({
      items: [item(1), item(2), item(3)], characters: [char('A', 'p')],
      simResults: [sim('p', 1, 'need'), sim('p', 2, 'pass'), sim('p', 3, 'need')],
      wishlist: [wl('A', 2, 1), wl('A', 3, 1)],
    }));
    expect(needsDiscussion(ix, ix.item(1)!)).toBe(true);
    expect(needsDiscussion(ix, ix.item(2)!)).toBe(true);
    expect(needsDiscussion(ix, ix.item(3)!)).toBe(false);
  });
  test('wants lists raiders with demand, highest first', () => {
    const ix = buildIndex(snap({ items: [item(1)], characters: [char('A', 'p'), char('B', null)], simResults: [sim('p', 1, 'if_free')], wishlist: [wl('B', 1, 1)] }));
    expect(wants(ix, ix.item(1)!).map((w) => [w.character.name, w.demand])).toEqual([['B', 1], ['A', 0.5]]);
  });
});
