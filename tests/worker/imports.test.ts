import { env } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import { fetchSimPages } from '../../src/worker/simFetch';
import { login, put, state } from './helpers';

// Worker tests run inside workerd (no node:fs), so fixtures come in through Vite's ?raw imports.
import lootCsv from '../fixtures/tmb-forever-loot.csv?raw';
import charsJson from '../fixtures/tmb-characters.json?raw';
import furyHtml from '../fixtures/lyporp-warrior-fury.html?raw';

let cookie = '';
beforeAll(async () => { cookie = await login(); });

const post = (kind: string, step: 'preview' | 'apply', body: unknown) => put(`/api/imports/${kind}/${step}`, body, cookie, 'POST');

test('loot csv preview then apply', async () => {
  const p = await post('loot-csv', 'preview', { text: lootCsv, filename: 'forever.csv' });
  expect(p.status).toBe(200);
  expect((await p.json() as any).summary[0]).toBe('286 new items');
  expect((await state()).items.length).toBe(0);
  const a = await post('loot-csv', 'apply', { text: lootCsv, filename: 'forever.csv' });
  expect(a.status).toBe(200);
  expect((await state()).items.length).toBe(286);
  const imports = (await env.DB.prepare('SELECT kind, uploaded_by FROM imports').all()).results;
  expect(imports).toEqual([{ kind: 'loot-csv', uploaded_by: 'Tester' }]);
});

test('html upload is a 400 with a clear message', async () => {
  const r = await post('tmb-characters', 'preview', { text: '<!doctype html><title>Login</title>' });
  expect(r.status).toBe(400);
  expect((await r.json() as any).error).toMatch(/web page/);
});

test('tmb characters apply clears ticks and filters by raid group', async () => {
  await put('/api/settings', { settings: { raidGroupName: 'Hyjal 20' }, version: 0 }, cookie);
  await env.DB.prepare(`INSERT INTO checklist_ticks (item_id,kind,character,target_position,ticked_by,ticked_at) VALUES (1,'add','X',1,'t','t')`).run();
  const r = await post('tmb-characters', 'apply', { text: charsJson });
  expect(r.status).toBe(200);
  const s = await state();
  expect(s.characters.map((c: any) => c.name).sort()).toEqual(['Fuzzytooth', 'Healbot', 'Velgah']);
  expect(s.wishlist.length).toBe(2);
  expect(s.tmbPrios.length).toBe(1);
  expect(s.ticks).toEqual([]);
});

test('lyporp json apply', async () => {
  const text = JSON.stringify({ profiles: { 'mage-fire': { metric: 'dps', items: [{ itemId: 278208, name: 'Seed of Eternity', rating: 'need', gain: 22.8, slot: 'Trinket', armorType: null, ilvl: 70, token: null, boss: 'Bandalar', raid: 'Hyjal Summit' }] } } });
  const r = await post('lyporp-json', 'apply', { text });
  expect(r.status).toBe(200);
  const s = await state();
  expect(s.simResults).toEqual([{ simProfile: 'mage-fire', itemId: 278208, rating: 'need', gain: 22.8, metric: 'dps' }]);
  expect(s.items.find((i: any) => i.itemId === 278208).slot).toBe('Trinket');
});

test('unknown kind', async () => { expect((await post('nope', 'preview', {})).status).toBe(404); });

test('fetchSimPages collects pages and errors', async () => {
  const page = '<div class="ls-big">+1 DPS</div><details class="ls-item"><summary><span class="ls-name">X</span><span class="ls-v"><span class="ls-d">+1.0</span><span class="ls-chip ls-pass">Pass</span></span><span class="ls-src">B · R</span></summary><div class="ls-det"><p><b>Neck</b> <a href="https://www.wowhead.com/forever/item=9">x</a></p></div></details>';
  const seen: string[] = [];
  const res = await fetchSimPages('https://lyporp.com/cringe/loot-sims/', async (url: string) => {
    seen.push(url);
    return url.endsWith('/rogue') ? new Response('down', { status: 502 }) : new Response(page);
  });
  expect(seen.length).toBe(21);
  expect(res.results.length).toBe(20);
  expect(res.errors).toEqual(['rogue: page returned 502']);
});

test('fetchSimPages parses the real fury page through an injected fetcher', async () => {
  const res = await fetchSimPages('https://lyporp.com/cringe/loot-sims', async (url: string) =>
    url.endsWith('/warrior-fury') ? new Response(furyHtml) : new Response('gone', { status: 404 }));
  expect(res.results.length).toBeGreaterThan(0);
  expect(res.results.every((r) => r.simProfile === 'warrior-fury')).toBe(true);
  expect(res.errors.length).toBe(20);
});

test('a timed-out page is a per-page error and the rest still import', async () => {
  const inits: (RequestInit | undefined)[] = [];
  const res = await fetchSimPages('https://lyporp.com/cringe/loot-sims/', async (url: string, init?: RequestInit) => {
    inits.push(init);
    if (url.endsWith('/warrior-fury')) throw new DOMException('The operation timed out', 'TimeoutError');
    if (url.endsWith('/mage-fire')) return new Response('', { status: 302, headers: { Location: 'https://evil.example/' } });
    return new Response(furyHtml);
  });
  expect(inits.length).toBe(21);
  for (const i of inits) { expect(i?.redirect).toBe('manual'); expect(i?.signal).toBeInstanceOf(AbortSignal); }
  expect(res.errors).toContain('warrior-fury: The operation timed out');
  expect(res.errors).toContain('mage-fire: page returned 302');
  expect(res.results.length).toBeGreaterThan(0);
});
