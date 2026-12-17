import { planCharacters, planLootCsv, planSims, type Plan } from '../../core/imports';
import { ImportError } from '../../core/parse/errors';
import { parseLyporpJson } from '../../core/parse/lyporpSims';
import { parseTmbCharacters } from '../../core/parse/tmbCharacters';
import { parseTmbLootCsv } from '../../core/parse/tmbLootCsv';
import type { Snapshot } from '../../core/types';
import { newApp, officerName } from '../app';
import {
  auditStmt, importStmt, insertReceivedStmts, loadSnapshot, replacePriosStmts, replaceSimProfileStmts,
  replaceWishlistStmts, upsertCharacterStmt, upsertItemStmt,
} from '../db';
import type { Env } from '../env';
import { fetchSimPages } from '../simFetch';

type Built = { plan: Plan<unknown>; statements: (db: D1Database, now: string) => D1PreparedStatement[] };

async function build(kind: string, text: string, current: Snapshot, env: Env): Promise<Built | null> {
  if (kind === 'loot-csv') {
    const { items, errors } = parseTmbLootCsv(text);
    const plan = planLootCsv(current, items, errors);
    return { plan, statements: (db, now) => plan.apply.upsertItems.map((i) => upsertItemStmt(db, i, now)) };
  }
  if (kind === 'tmb-characters') {
    const plan = planCharacters(current, parseTmbCharacters(text, current.settings.raidGroupName));
    return {
      plan,
      statements: (db, now) => [
        ...plan.apply.characters.map((c) => upsertCharacterStmt(db, c, now)),
        ...replaceWishlistStmts(db, plan.apply.wishlist),
        ...replacePriosStmts(db, plan.apply.prios),
        ...insertReceivedStmts(db, plan.apply.newReceived),
        db.prepare('DELETE FROM checklist_ticks'),
      ],
    };
  }
  if (kind === 'lyporp-json' || kind === 'lyporp-fetch') {
    const parsed = kind === 'lyporp-json' ? parseLyporpJson(text) : await fetchSimPages(env.LYPORP_SIMS_URL || 'https://lyporp.com/cringe/loot-sims/');
    const plan = planSims(current, parsed);
    return {
      plan,
      statements: (db, now) => [
        ...replaceSimProfileStmts(db, plan.apply.profiles, plan.apply.simResults),
        ...plan.apply.itemUpdates.map((i) => upsertItemStmt(db, i, now)),
      ],
    };
  }
  return null;
}

export const importRoutes = newApp();

importRoutes.post('/:kind/:step{preview|apply}', async (c) => {
  const { kind, step } = c.req.param();
  const body = await c.req.json<{ text?: string; filename?: string }>().catch(() => ({} as { text?: string; filename?: string }));
  try {
    const current = await loadSnapshot(c.env.DB);
    const built = await build(kind, body.text ?? '', current, c.env);
    if (!built) return c.json({ error: `Unknown import kind: ${kind}` }, 404);
    const { summary, errors } = built.plan;
    if (step === 'apply') {
      const now = c.get('now');
      const who = officerName(c.get('viewer'));
      await c.env.DB.batch([
        ...built.statements(c.env.DB, now),
        importStmt(c.env.DB, kind, body.filename ?? null, who, summary, now),
        auditStmt(c.env.DB, who, `import.${kind}`, 'import', null, { summary, errors: errors.length }, now),
      ]);
    }
    return c.json({ summary, errors });
  } catch (e) {
    if (e instanceof ImportError) return c.json({ error: e.message }, 400);
    throw e;
  }
});
