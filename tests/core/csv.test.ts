import { expect, test } from 'vitest';
import { parseCsv, toCsv } from '../../src/core/parse/csv';

test('parses quotes, commas, doubled quotes and CRLF', () => {
  const rows = parseCsv('a,"b,c","say ""hi"""\r\n1,2,3\n');
  expect(rows).toEqual([['a', 'b,c', 'say "hi"'], ['1', '2', '3']]);
});
test('toCsv round-trips', () => {
  const rows = [['x', 'y, z', 'q"r'], ['1', '', '3']];
  expect(parseCsv(toCsv(rows))).toEqual(rows);
});
