import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseTmbCharacters } from '../../src/core/parse/tmbCharacters';

const text = readFileSync('tests/fixtures/tmb-characters.json', 'utf8');

test('filters to the raid group and skips alts', () => {
  const r = parseTmbCharacters(text, 'Hyjal 20');
  expect(r.characters.map((c) => c.name)).toEqual(['Velgah', 'Fuzzytooth', 'Healbot']);
  expect(r.skipped).toEqual({ alts: 1, otherGroups: 1 });
  expect(r.characters[0]).toEqual({ name: 'Velgah', class: 'mage', tmbSpec: 'Fire', simProfile: 'mage-fire', active: true });
  expect(r.characters[2]!.simProfile).toBeNull();
});
test('empty group setting keeps every non-alt', () => {
  expect(parseTmbCharacters(text, '').characters.length).toBe(4);
});
test('wishlist, prios and received', () => {
  const r = parseTmbCharacters(text, 'Hyjal 20');
  expect(r.wishlist).toEqual([
    { character: 'Velgah', itemId: 278208, rank: 1, isOffspec: false },
    { character: 'Velgah', itemId: 278519, rank: 4, isOffspec: true },
  ]);
  expect(r.prios).toEqual([{ character: 'Velgah', itemId: 278208, rank: 2, isReceived: false }]);
  expect(r.received).toEqual([{ character: 'Velgah', itemId: 278203, receivedAt: '2026-12-12' }]);
});
test('rejects html and non-arrays', () => {
  expect(() => parseTmbCharacters('<html>', '')).toThrow(/web page/);
  expect(() => parseTmbCharacters('{"a":1}', '')).toThrow(/characters-with-items/);
});
