import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fairness } from '../../src/core/fairness';
import { buildIndex } from '../../src/core/index';
import { entriesFromGroups } from '../../src/core/positions';
import { char, item, snap } from './helpers';

// The council's real first loot pass, with slots in the sim pages' wording.
const rows = JSON.parse(readFileSync('tests/fixtures/first-pass.json', 'utf8')) as { itemId: number; slot: string; order: string[] }[];

test('first loot pass replay', () => {
  const names = [...new Set(rows.flatMap((r) => r.order))];
  expect([rows.length, names.length]).toEqual([90, 20]);
  const r = fairness(buildIndex(snap({
    items: rows.map((x) => item(x.itemId, undefined, { slot: x.slot })),
    characters: names.map((n) => char(n)),
    orders: rows.flatMap((x) => entriesFromGroups(x.itemId, x.order.map((n) => [n]))),
  })));
  const ratio = (n: string) => r.raiders.find((x) => x.name === n)!.score / r.average;
  expect(r.average).toBeCloseTo(5.45, 2);
  expect(r.ahead).toEqual(['Thirty Rack']);
  expect(r.behind).toEqual(['Erboda Everforge']);
  expect(ratio('Thirty Rack')).toBeCloseTo(1.59, 2);
  expect(ratio('Erboda Everforge')).toBeCloseTo(0.48, 2);
  // Of the weapons, only the sword and off-hand count; the two staves do not.
  const weapons = r.raiders.find((x) => x.name === 'Thirty Rack')!.positions.filter((p) => [17067, 228166, 278221, 278229].includes(p.itemId));
  expect(Object.fromEntries(weapons.map((p) => [p.itemId, p.counted]))).toEqual({ 17067: true, 228166: false, 278221: true, 278229: false });
});
