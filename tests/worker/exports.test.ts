import { env, SELF } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import { BASE } from './helpers';

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO items (item_id,name,raid,boss,updated_at) VALUES (10,'Dreampiercer','Hyjal Summit','Bandalar','x')`),
    env.DB.prepare(`INSERT INTO characters (name,class,updated_at) VALUES ('A','warrior','x'),('B','hunter','x')`),
    env.DB.prepare(`INSERT INTO decisions (item_id,contested,version) VALUES (10,'yes',1)`),
    env.DB.prepare(`INSERT INTO loot_order (item_id,position,character) VALUES (10,1,'A'),(10,1,'B')`),
  ]);
});

test('gargul', async () => {
  const r = await SELF.fetch(`${BASE}/api/exports/gargul.txt`);
  expect(r.headers.get('Content-Type')).toMatch(/text\/plain/);
  expect(await r.text()).toBe('10,A|B\n');
});
test('csv downloads', async () => {
  const r = await SELF.fetch(`${BASE}/api/exports/priority.csv`);
  expect(r.headers.get('Content-Type')).toMatch(/text\/csv/);
  expect(r.headers.get('Content-Disposition')).toMatch(/attachment; filename="priority.csv"/);
  expect(await r.text()).toBe('Item,Order\nDreampiercer,A|B\n');
  expect((await SELF.fetch(`${BASE}/api/exports/items.csv`)).status).toBe(200);
});
test('checklist', async () => {
  const r = await SELF.fetch(`${BASE}/api/exports/tmb-checklist`);
  expect((await r.json() as any)[0].steps.map((s: any) => s.character)).toEqual(['A', 'B']);
});
