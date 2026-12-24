import { describe, expect, test } from 'vitest';
import { planCharacters, planLootCsv, planSims } from '../../src/core/imports';
import type { ParsedCharacters } from '../../src/core/parse/tmbCharacters';
import type { ParsedSims } from '../../src/core/parse/lyporpSims';
import { char, item, snap } from './helpers';

describe('planLootCsv', () => {
  test('insert, update non-manual, keep manual', () => {
    const current = snap({ items: [item(1, 'Old', { slot: 'Neck', tokenFor: [9] }), item(2, 'Mine', { isManual: true })] });
    const plan = planLootCsv(current, [item(1, 'New Name'), item(2, 'Theirs'), item(3, 'Fresh')]);
    expect(plan.apply.upsertItems.map((i) => [i.itemId, i.name, i.slot, i.tokenFor])).toEqual([[1, 'New Name', 'Neck', [9]], [3, 'Fresh', null, null]]);
    expect(plan.summary).toEqual(['1 new items', '1 items updated', '1 hand-edited items left unchanged']);
  });
});

describe('planCharacters', () => {
  const parsed: ParsedCharacters = {
    characters: [char('Velgah', 'mage-fire'), char('Newbie', 'rogue')],
    wishlist: [{ character: 'Velgah', itemId: 1, rank: 1, isOffspec: false }],
    prios: [{ character: 'Velgah', itemId: 1, rank: 2, isReceived: false }],
    received: [
      { character: 'Velgah', itemId: 1, receivedAt: '2026-12-12' },
      { character: 'Velgah', itemId: 1, receivedAt: '2026-12-05' },
      { character: 'Velgah', itemId: 999, receivedAt: '2026-12-05' },
    ],
    skipped: { alts: 2, otherGroups: 3 }, errors: [],
  };
  const current = snap({
    items: [item(1)],
    characters: [char('Velgah', 'mage-frost'), char('Gone', 'warlock')],
    simResults: [{ simProfile: 'mage-frost', itemId: 1, rating: 'need', gain: 1, metric: 'dps' }],
    received: [{ character: 'velgah', itemId: 1, receivedAt: '2026-12-05', awardWeight: 0.7 }],
  });
  test('roster changes', () => {
    const plan = planCharacters(current, parsed);
    const by = Object.fromEntries(plan.apply.characters.map((c) => [c.name, c]));
    expect(by.Velgah).toMatchObject({ simProfile: 'mage-frost', active: true });
    expect(by.Newbie).toMatchObject({ simProfile: 'rogue', active: true });
    expect(by.Gone).toMatchObject({ active: false });
  });
  test('received merge freezes weight for new rows only', () => {
    const plan = planCharacters(current, parsed);
    // no loot order → minimum credit
    expect(plan.apply.newReceived).toEqual([{ character: 'Velgah', itemId: 1, receivedAt: '2026-12-12', awardWeight: 0.1 }]);
    expect(plan.summary).toContain('1 new received items');
    expect(plan.summary).toContain('1 received items from other raids ignored');
    expect(plan.summary).toContain('skipped 2 alts and 3 characters in other raid groups');
  });
  test('award weight comes from the saved order', () => {
    const cur = { ...current, received: [], orders: [{ itemId: 1, position: 1, character: 'Velgah' }, { itemId: 1, position: 2, character: 'Gone' }] };
    expect(planCharacters(cur, parsed).apply.newReceived[0]!.awardWeight).toBe(0.5);
  });
});

describe('planCharacters raid scoping', () => {
  test('received rows for items of another raid are counted as other raids and not imported', () => {
    const cur = snap({ items: [item(1), item(5, 'Onyxia Cloak', { raid: 'Onyxia' })] });
    const parsed = { characters: [], wishlist: [], prios: [], skipped: { alts: 0, otherGroups: 0 }, errors: [],
      received: [{ character: 'Velgah', itemId: 5, receivedAt: '2026-12-12' }, { character: 'Velgah', itemId: 1, receivedAt: '2026-12-12' }] } as any;
    const plan = planCharacters(cur, parsed);
    expect(plan.apply.newReceived.map((r) => r.itemId)).toEqual([1]);
    expect(plan.summary).toContain('1 received items from other raids ignored');
  });
});

describe('planSims', () => {
  test('replaces profiles, fills item info, maps tokens', () => {
    const current = snap({ items: [item(500, 'Corrupted Pauldrons of the Harbinger'), item(278933, 'Riptide Pendant'), item(7, 'Hand Made', { isManual: true })] });
    const parsed: ParsedSims = {
      results: [
        { simProfile: 'warrior-fury', itemId: 280903, rating: 'need', gain: 19.6, metric: 'dps' },
        { simProfile: 'warrior-fury', itemId: 278933, rating: 'if_free', gain: 4.8, metric: 'dps' },
      ],
      itemInfo: [
        { itemId: 280903, name: 'Shoulders of Glory', slot: 'Shoulder', armorType: 'plate', ilvl: 70, token: 'corrupted pauldrons of the harbinger', boss: 'Kathris the Haunted', raid: 'Hyjal Summit' },
        { itemId: 278933, name: 'Riptide Pendant', slot: 'Neck', armorType: null, ilvl: 68, token: null, boss: 'Well of Sorrow', raid: 'Barrow Deeps' },
        { itemId: 7, name: 'Hand Made', slot: 'Back', armorType: 'cloth', ilvl: 70, token: null, boss: 'X', raid: 'Hyjal Summit' },
      ],
      errors: [],
    };
    const plan = planSims(current, parsed);
    expect(plan.apply.profiles).toEqual(['warrior-fury']);
    expect(plan.apply.simResults.length).toBe(2);
    const by = Object.fromEntries(plan.apply.itemUpdates.map((i) => [i.itemId, i]));
    expect(by[500]).toMatchObject({ tokenFor: [280903], slot: 'Shoulder' });
    expect(by[278933]).toMatchObject({ slot: 'Neck', ilvl: 68 });
    expect(by[7]).toBeUndefined();
    expect(plan.summary).toEqual(['2 sim results for 1 specs', '2 items got slot details', '1 tier tokens mapped']);
  });

  test('an already mapped token still gets its slot, a hand-edited one does not', () => {
    const info = (itemId: number, token: string) => ({ itemId, name: 'Piece', slot: 'Shoulder', armorType: 'plate', ilvl: 70, token, boss: null, raid: null });
    const plan = planSims(snap({ items: [item(500, 'Tok', { tokenFor: [11] }), item(501, 'Mine', { tokenFor: [12], isManual: true })] }), { results: [], itemInfo: [info(11, 'Tok'), info(12, 'Mine')], errors: [] });
    expect(plan.apply.itemUpdates.map((i) => [i.itemId, i.slot, i.tokenFor])).toEqual([[500, 'Shoulder', [11]]]);
    expect(plan.summary).toEqual(['0 sim results for 0 specs', '1 items got slot details', '0 tier tokens mapped']);
  });
});
