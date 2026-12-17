import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseTmbLootCsv } from '../../src/core/parse/tmbLootCsv';
import { ImportError } from '../../src/core/parse/errors';

const text = readFileSync('tests/fixtures/tmb-forever-loot.csv', 'utf8');

test('parses the real Forever table', () => {
  const { items, errors } = parseTmbLootCsv(text);
  expect(errors).toEqual([]);
  expect(items.length).toBe(286);
  expect(items.filter((i) => i.raid === 'Hyjal Summit').length).toBe(206);
  const dp = items.find((i) => i.name === 'Dreampiercer')!;
  expect(dp).toMatchObject({ itemId: 278202, boss: 'Bandalar', raid: 'Hyjal Summit', quality: 'epic', isManual: false, tokenFor: null });
});
test('rejects html', () => {
  expect(() => parseTmbLootCsv('<!doctype html><html>login</html>')).toThrow(ImportError);
  expect(() => parseTmbLootCsv('<!doctype html>')).toThrow(/web page/);
});
test('rejects wrong header', () => {
  expect(() => parseTmbLootCsv('a,b\n1,2')).toThrow(/instance_name,source_name,item_name/);
});
test('reports bad item ids per row', () => {
  const { items, errors } = parseTmbLootCsv('instance_name,source_name,item_name,item_quality,item_id,url\nHyjal Summit,Bandalar,Thing,epic,abc,x\n');
  expect(items).toEqual([]);
  expect(errors[0]).toMatch(/row 2/);
});
