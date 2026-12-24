import { describe, expect, test } from 'vitest';
import { countedEntries, hasSlot, KNOWN_SLOTS, type SlotEntry } from '../../src/core/slots';

let id = 0;
const e = (slot: string | null, value: number, extra: Partial<SlotEntry> = {}): SlotEntry => ({ itemId: ++id, slot, value, received: false, position: 1, ...extra });
const counted = (...entries: SlotEntry[]) => { const c = countedEntries(entries); return entries.map((x) => c.has(x)); };

describe('weapons', () => {
  test('a two-hander or a one-hand set, never both', () => {
    expect(counted(e('Two-hand staff', 1), e('Main-hand sword', 0.7), e('Off-hand held', 0.2))).toEqual([true, false, false]);
    expect(counted(e('Two-hand staff', 1), e('Main-hand sword', 0.7), e('Off-hand held', 0.5))).toEqual([false, true, true]);
  });
  test('only the best two-hander', () => expect(counted(e('Two-hand staff', 0.5), e('Two-hand axe', 0.25))).toEqual([true, false]));
  test('two one-handers fill both hands, a third does not count', () => {
    expect(counted(e('One-hand sword', 3), e('One-hand axe', 2), e('One-hand mace', 1))).toEqual([true, true, false]);
  });
  test('two main-hand-only items cannot be worn together', () => expect(counted(e('Main-hand dagger', 2), e('Main-hand sword', 1))).toEqual([true, false]));
  test('one-hand pairs with main-hand or off-hand', () => {
    expect(counted(e('One-hand sword', 1), e('Main-hand sword', 1))).toEqual([true, true]);
    expect(counted(e('One-hand sword', 1), e('Off-hand shield', 1))).toEqual([true, true]);
  });
  test.each(['Held In Off-hand', 'Shield'])('"%s" is an off-hand', (slot) => {
    expect(counted(e('Two-hand staff', 1), e(slot, 0.5))).toEqual([true, false]);
    expect(counted(e('Two-hand staff', 0.25), e(slot, 0.5))).toEqual([false, true]);
    expect(counted(e('Main-hand sword', 1), e(slot, 0.5))).toEqual([true, true]);
  });
  test('known slot names follow the sim pages', () => {
    expect(KNOWN_SLOTS).toEqual(['Head', 'Neck', 'Shoulder', 'Back', 'Chest', 'Wrist', 'Hands', 'Waist', 'Legs', 'Feet', 'Finger', 'Trinket', 'Two-hand', 'One-hand', 'Main-hand', 'Off-hand', 'Ranged / relic']);
  });
});

describe('other slots', () => {
  test('best two rings and trinkets', () => {
    expect(counted(e('Finger', 1), e('Finger', 3), e('Finger', 2))).toEqual([false, true, true]);
    expect(counted(e('Trinket', 1), e('Trinket', 1), e('Trinket', 0.5))).toEqual([true, true, false]);
  });
  test('best one elsewhere, matched loosely', () => {
    expect(counted(e('Neck', 1), e(' neck ', 0.5), e('Back', 0.5))).toEqual([true, false, true]);
    expect(counted(e('two hand Staff', 1), e('Two-hand staff', 0.5))).toEqual([true, false]);
  });
  test('items with no slot always count', () => {
    expect(counted(e(null, 1), e('', 0.5), e(null, 0.1))).toEqual([true, true, true]);
    expect([hasSlot(null), hasSlot(' '), hasSlot('Neck')]).toEqual([false, false, true]);
  });
});

describe('ties between two-item sets', () => {
  const picked = (...entries: SlotEntry[]) => { const c = countedEntries(entries); return entries.filter((x) => c.has(x)).map((x) => x.itemId).sort(); };
  const ring = (itemId: number, position: number, extra: Partial<SlotEntry> = {}) => e('Finger', 1, { itemId, position, ...extra });
  test('the second item is picked by position before item id', () => {
    expect(picked(ring(9, 1), ring(1, 3), ring(5, 2))).toEqual([5, 9]);
  });
  test('input order does not matter', () => {
    const trinket = (itemId: number) => e('Trinket', 1, { itemId });
    expect(picked(trinket(1), trinket(2), trinket(3))).toEqual([1, 2]);
    expect(picked(trinket(1), trinket(3), trinket(2))).toEqual([1, 2]);
  });
  test('a received ring does not hide the planned positions', () => {
    expect(picked(ring(2, 0, { received: true }), ring(3, 2), ring(4, 1))).toEqual([2, 4]);
  });
});

describe('received items', () => {
  const got = { received: true, position: 0 };
  test('a better planned item replaces it, a worse one adds nothing', () => {
    expect(counted(e('Neck', 0.5, got), e('Neck', 2))).toEqual([false, true]);
    expect(counted(e('Neck', 0.5, got), e('Neck', 0.25))).toEqual([true, false]);
  });
  test('never less than what was received in the slot', () => {
    expect(counted(e('Neck', 0.5, got), e('Neck', 0.6, got), e('Neck', 1))).toEqual([true, true, false]);
  });
  test('received items win when their sum equals a planned item', () => {
    expect(counted(e('Neck', 0.5, got), e('Neck', 0.5, got), e('Neck', 1))).toEqual([true, true, false]);
  });
  test('received wins a tie, then more items, then position', () => {
    expect(counted(e('Neck', 1), e('Neck', 1, got))).toEqual([false, true]);
    expect(counted(e('Two-hand staff', 0.5), e('Main-hand sword', 0.5), e('Off-hand held', 0))).toEqual([false, true, true]);
    expect(counted(e('Neck', 1, { position: 2 }), e('Neck', 1))).toEqual([false, true]);
  });
});
