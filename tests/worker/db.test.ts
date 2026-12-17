import { env } from 'cloudflare:test';
import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { auditStmt, bumpDecisionVersion, chunkedInsert, ensureDecisionStmt, loadSnapshot, tickStmt, upsertCharacterStmt, upsertItemStmt } from '../../src/worker/db';

const NOW = '2026-12-16T00:00:00Z';

describe('db', () => {
  test('empty snapshot', async () => {
    const s = await loadSnapshot(env.DB);
    expect(s.items).toEqual([]);
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(s.settingsVersion).toBe(0);
  });

  test('round-trips rows', async () => {
    await env.DB.batch([
      upsertItemStmt(env.DB, { itemId: 5, name: 'Token', raid: 'Hyjal Summit', boss: 'Kathris', slot: null, armorType: null, ilvl: 70, quality: 'epic', tokenFor: [11, 12], isManual: true }, NOW),
      upsertCharacterStmt(env.DB, { name: 'Velgah', class: 'mage', tmbSpec: 'Fire', simProfile: 'mage-fire', active: false }, NOW),
      tickStmt(env.DB, { itemId: 5, kind: 'remove', character: 'Velgah', targetPosition: null }, 'tester', NOW),
      auditStmt(env.DB, 'tester', 'test', 'item:5', null, { a: 1 }, NOW),
    ]);
    const s = await loadSnapshot(env.DB);
    expect(s.items[0]).toEqual({ itemId: 5, name: 'Token', raid: 'Hyjal Summit', boss: 'Kathris', slot: null, armorType: null, ilvl: 70, quality: 'epic', tokenFor: [11, 12], isManual: true });
    expect(s.characters[0]).toEqual({ name: 'Velgah', class: 'mage', tmbSpec: 'Fire', simProfile: 'mage-fire', active: false });
    expect(s.ticks[0]).toEqual({ itemId: 5, kind: 'remove', character: 'Velgah', targetPosition: null });
  });

  test('audit binds null for undefined values', async () => {
    await env.DB.batch([auditStmt(env.DB, 'tester', 'test', 'x', undefined, undefined, NOW)]);
    const r = await env.DB.prepare('SELECT before, after FROM audit_log WHERE target = ?').bind('x').first();
    expect(r).toEqual({ before: null, after: null });
  });

  test('chunked insert stays under 100 params', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ['p', i + 1, 'pass', 0, 'dps']);
    const stmts = chunkedInsert(env.DB, 'sim_results', ['sim_profile', 'item_id', 'rating', 'gain', 'metric'], rows);
    expect(stmts.length).toBe(Math.ceil(250 / 20));
    await env.DB.batch(stmts);
    expect((await loadSnapshot(env.DB)).simResults.length).toBe(250);
  });

  test('decision version bump detects stale writes', async () => {
    await ensureDecisionStmt(env.DB, 9).run();
    expect(await bumpDecisionVersion(env.DB, 9, 0)).toBe(true);
    expect(await bumpDecisionVersion(env.DB, 9, 0)).toBe(false);
    expect(await bumpDecisionVersion(env.DB, 9, 1)).toBe(true);
  });
});
