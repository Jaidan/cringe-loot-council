import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseLyporpHtml, parseLyporpJson } from '../../src/core/parse/lyporpSims';

const html = readFileSync('tests/fixtures/lyporp-warrior-fury.html', 'utf8');

test('parses the warrior-fury page', () => {
  const r = parseLyporpHtml(html, 'warrior-fury');
  expect(r.errors).toEqual([]);
  expect(r.results.length).toBe(285);
  const count = (k: string) => r.results.filter((x) => x.rating === k).length;
  expect([count('need'), count('if_free'), count('pass')]).toEqual([10, 24, 251]);
  expect(r.results.every((x) => x.metric === 'dps' && x.simProfile === 'warrior-fury')).toBe(true);
  expect(r.results.find((x) => x.itemId === 280903)).toEqual({ simProfile: 'warrior-fury', itemId: 280903, rating: 'need', gain: 19.6, metric: 'dps' });
  expect(r.itemInfo.find((x) => x.itemId === 280903)).toEqual({
    itemId: 280903, name: 'Shoulders of Glory', slot: 'Shoulder', armorType: 'plate', ilvl: 70,
    token: 'Corrupted Pauldrons of the Harbinger', boss: 'Kathris the Haunted', raid: 'Hyjal Summit',
  });
  expect(r.results.find((x) => x.itemId === 278933)).toMatchObject({ rating: 'if_free', gain: 4.8 });
  expect(r.itemInfo.find((x) => x.itemId === 278933)).toMatchObject({ slot: 'Neck', armorType: null, token: null, boss: 'Well of Sorrow', raid: 'Barrow Deeps' });
});

test('decodes entities and reads TPS pages', () => {
  const page = `<div class="ls-big">+10.0 TPS<small>x</small></div><details class="ls-item"><summary><span class="ls-name">Kel&#x27;s &amp; Co</span><span class="ls-v"><span class="ls-d ls-up">+3.0<small>x</small></span><span class="ls-chip ls-pass">Pass</span></span><span class="ls-src">Bandalar · Hyjal Summit</span></summary><div class="ls-det"><p><b>Trinket</b>, item level 70. <a href="https://www.wowhead.com/forever/item=5">x</a></p></div></details>`;
  const r = parseLyporpHtml(page, 'warrior-protection');
  expect(r.itemInfo[0]!.name).toBe("Kel's & Co");
  expect(r.results[0]).toEqual({ simProfile: 'warrior-protection', itemId: 5, rating: 'pass', gain: 3, metric: 'tps' });
});

test('rejects a page with no items', () => {
  expect(() => parseLyporpHtml('<html></html>', 'rogue')).toThrow(/no simmed items/);
});

test('parses the JSON format', () => {
  const r = parseLyporpJson(JSON.stringify({ profiles: { 'warrior-fury': { metric: 'dps', items: [
    { itemId: 280903, name: 'Shoulders of Glory', rating: 'need', gain: 19.6, slot: 'Shoulder', armorType: 'plate', ilvl: 70, token: 'Corrupted Pauldrons of the Harbinger', boss: 'Kathris the Haunted', raid: 'Hyjal Summit' },
  ] } } }));
  expect(r.results).toEqual([{ simProfile: 'warrior-fury', itemId: 280903, rating: 'need', gain: 19.6, metric: 'dps' }]);
  expect(r.itemInfo[0]!.token).toBe('Corrupted Pauldrons of the Harbinger');
});

test('rejects non-object profiles', () => {
  expect(() => parseLyporpJson('{"profiles": null}')).toThrow(/profiles/);
  expect(() => parseLyporpJson('{"profiles": []}')).toThrow(/profiles/);
  expect(() => parseLyporpJson('{"profiles": 3}')).toThrow(/profiles/);
});

test('records an error when the metric is missing', () => {
  const page = '<details class="ls-item"><summary><span class="ls-name">A</span><span class="ls-v"><span class="ls-d ls-up">+3.0</span><span class="ls-chip ls-pass">Pass</span></span><span class="ls-src">Bandalar · Hyjal Summit</span></summary><div class="ls-det"><p><b>Trinket</b>, item level 70. <a href="https://www.wowhead.com/forever/item=5">x</a></p></div></details>';
  const r = parseLyporpHtml(page, 'rogue');
  expect(r.results[0]!.metric).toBe('dps');
  expect(r.errors[0]).toMatch(/metric/);
});
