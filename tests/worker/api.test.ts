import { env, SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, test } from 'vitest';
import { BASE, ORIGIN, login, put, state } from './helpers';

let cookie = '';
beforeAll(async () => {
  cookie = await login();
  await env.DB.prepare(`INSERT INTO items (item_id,name,raid,boss,updated_at) VALUES (1,'Dreampiercer','Hyjal Summit','Bandalar','x')`).run();
  await env.DB.prepare(`INSERT INTO characters (name,class,updated_at) VALUES ('A','warrior','x'),('B','hunter','x')`).run();
});

describe('response hardening', () => {
  test('API, static asset and redirect responses carry frame-ancestors and nosniff', async () => {
    for (const r of [
      await SELF.fetch(`${BASE}/api/me`),
      await SELF.fetch(`${BASE}/index.html`),
      await SELF.fetch(`${ORIGIN}/cringe/loot-council`, { redirect: 'manual' }),
      await SELF.fetch(`${ORIGIN}/other`),
    ]) {
      expect(r.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'self'");
      expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });
});

describe('routing', () => {
  test('outside base is 404, bare base redirects', async () => {
    expect((await SELF.fetch(`${ORIGIN}/other`)).status).toBe(404);
    const r = await SELF.fetch(`${ORIGIN}/cringe/loot-council`, { redirect: 'manual' });
    expect(r.status).toBe(301);
    expect(r.headers.get('Location')).toBe('/cringe/loot-council/');
  });
  test('me', async () => {
    expect(await (await SELF.fetch(`${BASE}/api/me`)).json()).toEqual({ officer: false, who: null, authMode: 'passphrase', loginUrl: null });
    expect(await (await SELF.fetch(`${BASE}/api/me`, { headers: { Cookie: cookie } })).json()).toMatchObject({ officer: true, who: 'Tester' });
  });
  test('wrong passphrase', async () => {
    const r = await SELF.fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ passphrase: 'nope', name: 'X' }) });
    expect(r.status).toBe(401);
  });
});

describe('guards', () => {
  test('anonymous write is 401, missing origin is 403', async () => {
    expect((await put('/api/orders/1', { groups: [['A']], version: 0 })).status).toBe(401);
    const r = await SELF.fetch(`${BASE}/api/orders/1`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    expect(r.status).toBe(403);
  });
  test('non-JSON content type is refused', async () => {
    const r = await SELF.fetch(`${BASE}/api/orders/1`, { method: 'PUT', headers: { 'Content-Type': 'text/plain', Origin: ORIGIN, Cookie: cookie }, body: '{}' });
    expect(r.status).toBe(403);
  });
});

describe('orders and decisions', () => {
  test('save, version bump, conflict', async () => {
    const ok = await put('/api/orders/1', { groups: [['A'], ['B']], version: 0 }, cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ version: 1 });
    const s = await state(cookie);
    expect(s.decisions).toEqual([{ itemId: 1, note: null, version: 1 }]);
    expect(await env.DB.prepare('SELECT contested FROM decisions WHERE item_id = 1').first()).toEqual({ contested: 'auto' });
    expect(s.orders.map((o: any) => [o.character, o.position])).toEqual([['A', 1], ['B', 2]]);

    const stale = await put('/api/orders/1', { groups: [['B']], version: 0 }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'conflict', decision: { version: 1 }, groups: [['A'], ['B']] });
  });
  test('rejects unknown characters and duplicates', async () => {
    expect((await put('/api/orders/1', { groups: [['Ghost']], version: 1 }, cookie)).status).toBe(400);
    expect((await put('/api/orders/1', { groups: [['A'], ['a']], version: 1 }, cookie)).status).toBe(400);
  });
  test('notes hidden from anonymous viewers', async () => {
    // A page left open across the deploy still sends `contested`; it is ignored.
    const r = await put('/api/decisions/1', { contested: 'yes', note: 'hunters first', version: 1 }, cookie);
    expect(r.status).toBe(200);
    expect((await state(cookie)).decisions[0].note).toBe('hunters first');
    expect((await state()).decisions[0].note).toBeNull();
    expect(await env.DB.prepare('SELECT contested FROM decisions WHERE item_id = 1').first()).toEqual({ contested: 'auto' });
    expect((await put('/api/decisions/1', { note: 'hunters first', version: 2 }, cookie)).status).toBe(200);
  });
  test('audit log names the officer', async () => {
    const rows = (await env.DB.prepare('SELECT who, action FROM audit_log ORDER BY id').all()).results;
    expect(rows).toContainEqual({ who: 'Tester', action: 'order.save' });
    expect(rows).toContainEqual({ who: 'Tester', action: 'decision.save' });
  });
});

describe('other edits', () => {
  test('character sim profile', async () => {
    expect((await put('/api/characters/A', { simProfile: 'warrior-fury', active: true }, cookie)).status).toBe(200);
    expect((await put('/api/characters/A', { simProfile: 'made-up' }, cookie)).status).toBe(400);
    expect((await state()).characters.find((c: any) => c.name === 'A').simProfile).toBe('warrior-fury');
  });
  test('settings with version check', async () => {
    expect((await put('/api/settings', { settings: { pos2: 0.6 }, version: 0 }, cookie)).status).toBe(200);
    expect((await put('/api/settings', { settings: { pos2: 0.7 }, version: 0 }, cookie)).status).toBe(409);
    const s = await state();
    expect([s.settings.pos2, s.settingsVersion]).toEqual([0.6, 1]);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action='settings.save'`).first<{ n: number }>())!.n).toBe(1);
  });
  test('settings reject zero/negative values', async () => {
    for (const bad of [{ demandHigh: 0 }, { perRival: -1 }, { demandHigh: -1 }, { pos3: -0.1 }, { aheadAt: -5 }]) {
      expect((await put('/api/settings', { settings: bad, version: 1 }, cookie)).status).toBe(400);
    }
    const s = await state();
    expect([s.settings.demandHigh, s.settings.perRival, s.settingsVersion]).toEqual([3, 0.5, 1]);
  });
  test('settings reject wrong types and unknown keys', async () => {
    for (const bad of [{ pos1: 'x' }, { pos1: null }, { nope: 1 }, { raid: 'Hyjal Summit' }, { contestedAt: 3 }, { weightCap: 2 }, { raids: [] }, { raids: [''] }, { raids: 'Hyjal Summit' }, { raidGroupName: null }]) {
      expect((await put('/api/settings', { settings: bad, version: 1 }, cookie)).status).toBe(400);
    }
    const s = await state();
    expect([s.settings.pos1, s.settingsVersion]).toEqual([1, 1]);
  });
  test('manual item edit and ticks', async () => {
    expect((await put('/api/items/2', { name: 'New Drop', raid: 'Hyjal Summit', boss: 'Bandalar', slot: 'Neck' }, cookie)).status).toBe(200);
    expect((await state()).items.find((i: any) => i.itemId === 2)).toMatchObject({ name: 'New Drop', isManual: true, slot: 'Neck' });
    expect((await put('/api/ticks', { itemId: 1, kind: 'add', character: 'A', targetPosition: 1, ticked: true }, cookie)).status).toBe(200);
    expect((await state()).ticks).toEqual([{ itemId: 1, kind: 'add', character: 'A', targetPosition: 1 }]);
  });
  test('item update merges: omitted ilvl and quality are kept', async () => {
    await put('/api/items/7', { name: 'Gem', raid: 'Hyjal Summit', boss: 'Bandalar', ilvl: 70, quality: 'legendary', tokenFor: [3] }, cookie);
    expect((await put('/api/items/7', { name: 'Gem 2', boss: 'Bandalar', slot: 'Neck' }, cookie)).status).toBe(200);
    expect((await state()).items.find((i: any) => i.itemId === 7)).toMatchObject({ name: 'Gem 2', slot: 'Neck', ilvl: 70, quality: 'legendary', tokenFor: [3], raid: 'Hyjal Summit', isManual: true });
  });
  test('item update validates field types', async () => {
    const ok = { name: 'X', raid: 'Hyjal Summit', boss: 'B' };
    for (const bad of [{ tokenFor: 'nope' }, { tokenFor: [0] }, { tokenFor: [1.5] }, { ilvl: 'x' }, { quality: 5 }, { slot: 3 }, { name: '' }]) {
      expect((await put('/api/items/8', { ...ok, ...bad }, cookie)).status).toBe(400);
    }
  });
  test('tick writes are audited in the same batch', async () => {
    const n = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'tick.%'`).first<{ n: number }>())!.n;
    const before = await n();
    await put('/api/ticks', { itemId: 1, kind: 'add', character: 'A', targetPosition: 1, ticked: true }, cookie);
    await put('/api/ticks', { itemId: 1, kind: 'add', character: 'A', targetPosition: 1, ticked: false }, cookie);
    expect(await n()).toBe(before + 2);
  });
});

describe('guard regressions', () => {
  const anon = (path: string) => SELF.fetch(`${BASE}${path}`, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  test('paths ending in /login are still guarded', async () => {
    const before = (await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{ n: number }>())!.n;
    const decBefore = (await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions').first<{ n: number }>())!.n;
    await env.DB.prepare(`INSERT INTO characters (name,class,updated_at) VALUES ('Login','mage','x')`).run();
    for (const p of ['/api/characters/login', '/api/decisions/login', '/api/characters/Login']) {
      expect([401, 403]).toContain((await anon(p)).status);
    }
    const row = await env.DB.prepare(`SELECT sim_profile, active FROM characters WHERE name = 'Login'`).first();
    expect(row).toEqual({ sim_profile: null, active: 1 });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{ n: number }>())!.n).toBe(before);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions').first<{ n: number }>())!.n).toBe(decBefore);
  });
  test('logout needs no officer but needs origin', async () => {
    const ok = await SELF.fetch(`${BASE}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{}' });
    expect(ok.status).toBe(200);
    const bad = await SELF.fetch(`${BASE}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(bad.status).toBe(403);
  });
});

describe('validation hardening', () => {
  test('decision/order/tick ids must be real items', async () => {
    const dec = (await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions').first<{ n: number }>())!.n;
    for (const id of ['abc', '999', '0', '-1']) {
      expect((await put(`/api/decisions/${id}`, { note: null, version: 0 }, cookie)).status).toBe(400);
      expect((await put(`/api/orders/${id}`, { groups: [['A']], version: 0 }, cookie)).status).toBe(400);
    }
    expect((await put('/api/ticks', { itemId: 999, kind: 'add', character: 'A', targetPosition: 1, ticked: true }, cookie)).status).toBe(400);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions').first<{ n: number }>())!.n).toBe(dec);
  });
  test('malformed groups and active are 400', async () => {
    expect((await put('/api/orders/1', { groups: [[1]], version: 1 }, cookie)).status).toBe(400);
    expect((await put('/api/orders/1', { groups: ['A'], version: 1 }, cookie)).status).toBe(400);
    expect((await put('/api/orders/1', { groups: [null], version: 1 }, cookie)).status).toBe(400);
    expect((await put('/api/characters/A', { active: 'no' }, cookie)).status).toBe(400);
  });
  test('conflict response hides notes from non-officers, settings conflict leaves no audit row', async () => {
    const r = await SELF.fetch(`${BASE}/api/orders/1`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{"groups":[["A"]],"version":0}' });
    expect(r.status).toBe(401); // anonymous never reaches conflict(); officer path shows the note
    const c = await put('/api/orders/1', { groups: [['A']], version: 0 }, cookie);
    expect((await c.json() as any).decision.note).toBe('hunters first');
    const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action='settings.save'`).first<{ n: number }>())!.n;
    expect((await put('/api/settings', { settings: { pos2: 0.9 }, version: 0 }, cookie)).status).toBe(409);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action='settings.save'`).first<{ n: number }>())!.n).toBe(n);
  });
});

test('JSON null / non-object bodies are 400, not 500', async () => {
  for (const [path, method] of [['/api/orders/1', 'PUT'], ['/api/decisions/1', 'PUT'], ['/api/characters/A', 'PUT'], ['/api/settings', 'PUT'], ['/api/ticks', 'PUT'], ['/api/items/5', 'PUT']]) {
    for (const body of [null, 5, []]) expect((await put(path!, body, cookie, method)).status).toBe(400);
  }
});

// Last in the file: it saves settings, and earlier tests assert exact settings versions and audit counts.
test('saving a raids list replaces a stored raid key', async () => {
  await env.DB.prepare(`UPDATE settings SET json = '{"raid":"Hyjal Summit"}' WHERE id = 1`).run();
  const before = await state(cookie);
  expect(before.settings.raids).toEqual(['Hyjal Summit']);
  const raids = ['Hyjal Summit', "Onyxia's Lair"];
  expect((await put('/api/settings', { settings: { raids }, version: before.settingsVersion }, cookie)).status).toBe(200);
  expect((await state(cookie)).settings.raids).toEqual(raids);
  const row = await env.DB.prepare('SELECT json FROM settings WHERE id = 1').first<{ json: string }>();
  const stored = JSON.parse(row!.json);
  expect(stored.raids).toEqual(raids);
  expect(stored).not.toHaveProperty('raid');
});
