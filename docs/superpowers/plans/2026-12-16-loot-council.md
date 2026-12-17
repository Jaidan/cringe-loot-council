# Loot Council Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers-extended-cc:subagent-driven-development (recommended) or superpowers-extended-cc:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the <Cringe> loot council web app: officers score Hyjal Summit drops, mark contested items, set fair loot orders, and export them to Gargul and as a TMB checklist.

**Architecture:** One Cloudflare Worker (Hono) serves a Svelte SPA and a JSON API backed by D1. All domain logic (parsing, scoring, fairness, suggestions, exports) lives in `src/core/` as pure TypeScript shared by Worker and browser. The browser loads one snapshot of all data and computes scores locally, so what-if numbers are instant. The Worker uses the same core functions for imports and exports.

**Tech Stack:** TypeScript 5, Hono 4, Cloudflare Workers + D1 + static assets (Wrangler 4), Svelte 5 + Vite 6, Vitest 3, `@cloudflare/vitest-pool-workers`, `jose` (Access mode only).

**Spec:** `docs/superpowers/specs/2026-12-16-loot-council-design.md`. Read it before any task; this plan implements it.

## Global Constraints

- All domain logic in `src/core/` is pure: no `fetch`, no D1, no DOM, no `Date.now()` (pass timestamps in). Worker and web import from it; core imports from neither.
- Default settings values exactly as in the spec: simNeed 1.0, simIfFree 0.5, wlTop 1.0, wlMid 0.75, wlLow 0.5, wlOffspec 0.25, contestedAt 3.0, uncontestedAt 1.5, weightCap 2.0, weightFloor 0.1, pos1 1.0, pos2 0.5, pos3 0.25, posRest 0.10, aheadAt 1.5, behindAt 0.5.
- Loot order positions use competition ranking (tie at 1 → next is 3). Fairness, suggestions, Gargul export and TMB checklist all use *effective* positions (received and inactive raiders skipped, then re-ranked).
- Gargul export line format: `itemID,name1,name2|name3` (one line per item, `|` joins ties, no header).
- Character names are matched case-insensitively everywhere; stored with TMB's capitalization.
- Write routes: officer only, `Content-Type: application/json` required, `Origin` must equal the request's own origin. Auth failures fail closed.
- Officer notes (`decisions.note`) are never sent to non-officers.
- The app works under any base path (prod: `/cringe/loot-council/`): web uses hash routing and relative URLs; Worker strips `BASE_PATH`.
- Styling follows Lyporp's "Raid Console" tool theme (tokens in Task 15). Mockups: https://claude.ai/artifact/Hebw6GGHxDH5UrGRm8aBLH (layout A + Fairness view).
- No core/sub split: every active raider counts equally.

**User decisions (already made):**
- The tool owns the loot orders; exports go to Gargul plus a TMB checklist; TMB stays the record raiders see.
- v1 covers Hyjal Summit and the 20-player group only; roster of any size (22-24 expected).
- Host as a standalone Cloudflare Worker on a route under Lyporp's site; reuse his Discord sign-in via `/cringe/api/me`; fall back to Cloudflare Access, then a shared passphrase.
- Main screen is layout A (table + drawer) with no Decision column.
- Contested = blend of Lyporp sims and TMB wishlists, with officer override.
- Fairness = balance of the *planned* positions across raiders, weighted by contention; the position curve is a guess and must be tunable.
- Every weight is tunable in the UI.

## File Structure

```
package.json, tsconfig.json, vite.config.ts, vitest.config.ts, vitest.worker.config.ts, wrangler.jsonc
migrations/0001_init.sql                 D1 schema
src/core/
  types.ts                               shared types (Item, Character, Snapshot, Settings...)
  settings.ts                            DEFAULT_SETTINGS, mergeSettings
  names.ts                               nameKey() case-insensitive matching
  index.ts                               buildIndex(snapshot) lookup maps
  score.ts                               demand, contested score, suggestion, discussion flag
  positions.ts                           effective order + competition ranking
  fairness.ts                            fairness scores, average, outliers, what-if
  suggest.ts                             suggested starting order
  specMap.ts                             TMB class/spec → Lyporp sim profile
  parse/csv.ts                           RFC4180 CSV reader/writer
  parse/errors.ts                        ImportError, looksLikeHtml
  parse/tmbLootCsv.ts                    TMB Forever loot CSV → Item[]
  parse/tmbCharacters.ts                 TMB characters-with-items JSON → roster, wishlists, prios, received
  parse/lyporpSims.ts                    Lyporp spec page HTML / JSON → sim rows + item info
  imports.ts                             plan* functions: parsed data + current snapshot → ImportPlan (diff + rows)
  export/gargul.ts, export/tmbChecklist.ts, export/sheetCsv.ts
src/worker/
  index.ts                               Hono app, base path, assets, route wiring
  env.ts                                 Env bindings type
  auth.ts                                officer resolution (lyporp | access | passphrase), write guard
  db.ts                                  loadSnapshot + typed write helpers + audit
  routes/state.ts, routes/edits.ts, routes/imports.ts, routes/exports.ts
src/web/
  index.html, main.ts, App.svelte, theme.css
  lib/api.ts, lib/store.svelte.ts
  screens/Items.svelte, ItemDrawer.svelte, OrderEditor.svelte, Fairness.svelte, Roster.svelte, Imports.svelte, Exports.svelte, Settings.svelte
tests/core/*.test.ts, tests/worker/*.test.ts, tests/fixtures/*
```

---
### Task 0: Scaffold the project

**Goal:** A buildable, testable TypeScript repo with Worker, Svelte web, and two Vitest configs.

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `tsconfig.json`, `tsconfig.node.json`, `src/web/tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `vitest.worker.config.ts`, `wrangler.jsonc`, `.gitignore`, `src/core/version.ts`, `tests/core/smoke.test.ts`

**Acceptance Criteria:**
- [ ] `npm run test:core` runs and passes the smoke test
- [ ] `npm run typecheck` exits 0
- [ ] `node_modules/`, `dist/`, `.wrangler/` are git-ignored

**Verify:** `npm run test:core && npm run typecheck` → 1 test passed, no type errors

**Steps:**

- [ ] **Step 1: Write config files**

`package.json`:
```json
{
  "name": "loot-council",
  "private": true,
  "type": "module",
  "scripts": {
    "dev:web": "vite",
    "build": "vite build",
    "dev": "npm run build && wrangler dev",
    "test:core": "vitest run --config vitest.config.ts",
    "test:worker": "node -e \"require('fs').mkdirSync('dist/web',{recursive:true})\" && vitest run --config vitest.worker.config.ts",
    "test": "npm run test:core && npm run test:worker",
    "typecheck": "tsc -p tsconfig.json && tsc -p tsconfig.node.json && svelte-check --tsconfig ./src/web/tsconfig.json",
    "db:migrate:local": "wrangler d1 migrations apply loot-council --local"
  }
}
```

Install dependencies (latest majors listed in Tech Stack; if `@cloudflare/vitest-pool-workers` declares a peer `vitest` version, install exactly that one):
```bash
npm install hono jose
npm install -D typescript vite svelte @sveltejs/vite-plugin-svelte svelte-check vitest @cloudflare/vitest-pool-workers wrangler @cloudflare/workers-types @types/node
```

Three TypeScript configs, because Workers types, Node types and DOM types conflict if loaded together. Core code must type-check under all three (it uses none of them).

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "lib": ["ES2022"],
    "types": [],
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true
  }
}
```

`tsconfig.json` (Worker, core, Worker tests):
```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": { "types": ["@cloudflare/workers-types", "@cloudflare/vitest-pool-workers"] },
  "include": ["src/core", "src/worker", "tests/worker"]
}
```

`tsconfig.node.json` (core tests and config files, run under Node):
```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": { "types": ["node"] },
  "include": ["src/core", "tests/core", "*.ts"]
}
```

`src/web/tsconfig.json` (browser code, checked by svelte-check):
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2022", "DOM", "DOM.Iterable"], "types": ["svelte"] },
  "include": ["./**/*.ts", "./**/*.svelte", "../core/**/*.ts"]
}
```

`vite.config.ts` (web build; relative base so it works under any path):
```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  root: 'src/web',
  base: './',
  plugins: [svelte()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787' } },
});
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/core/**/*.test.ts'], environment: 'node' } });
```

`vitest.worker.config.ts`:
```ts
import path from 'node:path';
import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations(path.resolve('migrations'));
  return {
    test: {
      include: ['tests/worker/**/*.test.ts'],
      setupFiles: ['./tests/worker/apply-migrations.ts'],
      poolOptions: {
        workers: {
          singleWorker: true,
          wrangler: { configPath: './wrangler.jsonc' },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              AUTH_MODE: 'passphrase',
              OFFICER_PASSPHRASE: 'test-pass',
              SESSION_SECRET: 'test-secret',
              BASE_PATH: '/cringe/loot-council',
            },
          },
        },
      },
    },
  };
});
```

`wrangler.jsonc` (routes stay commented until Task 20):
```jsonc
{
  "name": "loot-council",
  "main": "src/worker/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": "./dist/web", "binding": "ASSETS", "run_worker_first": true },
  "d1_databases": [{ "binding": "DB", "database_name": "loot-council", "database_id": "local-dev-placeholder", "migrations_dir": "migrations" }],
  "vars": {
    "BASE_PATH": "/cringe/loot-council",
    "AUTH_MODE": "passphrase",
    "LYPORP_ME_URL": "https://lyporp.com/cringe/api/me",
    "ACCESS_TEAM_DOMAIN": "",
    "ACCESS_AUD": ""
  }
  // "routes": [{ "pattern": "lyporp.com/cringe/loot-council*", "zone_name": "lyporp.com" }]
}
```
`database_id` is replaced with the real id in Task 20; local dev and tests ignore it.

`.gitignore`:
```
node_modules/
dist/
.wrangler/
.dev.vars
```

- [ ] **Step 2: Write the smoke test**

`tests/core/smoke.test.ts`:
```ts
import { expect, test } from 'vitest';
import { CORE_VERSION } from '../../src/core/version';
test('core loads', () => { expect(CORE_VERSION).toBe(1); });
```

- [ ] **Step 3: Run it to see it fail**

Run: `npm run test:core` → FAIL (cannot find module `src/core/version`).

- [ ] **Step 4: Add the module**

`src/core/version.ts`:
```ts
export const CORE_VERSION = 1;
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npm run test:core && npm run typecheck` → 1 passed. (svelte-check finds no `.svelte` files until Task 15; if it errors on an empty include, add `src/web/placeholder.ts` containing `export {};` and delete it in Task 15.)

- [ ] **Step 6: Commit**
```bash
git add -A && git commit -m "chore: scaffold worker, web and test configs"
```

---

### Task 1: Core types, settings, names and index

**Goal:** Shared domain types, default settings, case-insensitive name keys, and a lookup index over a snapshot.

**Files:**
- Create: `src/core/types.ts`, `src/core/settings.ts`, `src/core/names.ts`, `src/core/index.ts`, `tests/core/helpers.ts`, `tests/core/index.test.ts`

**Acceptance Criteria:**
- [ ] `DEFAULT_SETTINGS` holds every spec default exactly
- [ ] `mergeSettings` fills missing keys from defaults and ignores unknown keys
- [ ] `buildIndex` finds sim results, wishlist entries and received rows case-insensitively by character name

**Verify:** `npm run test:core -- index` → all pass

**Steps:**

- [ ] **Step 1: Write types**

`src/core/types.ts`:
```ts
export type Rating = 'need' | 'if_free' | 'pass';
export type Metric = 'dps' | 'tps';
export type Contested = 'yes' | 'no' | 'auto';

export interface Item {
  itemId: number;
  name: string;
  raid: string;
  boss: string;
  slot: string | null;
  armorType: string | null;
  ilvl: number | null;
  quality: string | null;
  tokenFor: number[] | null; // class-piece item ids this token buys
  isManual: boolean;
}

export interface Character {
  name: string;
  class: string; // lower case, e.g. "warrior"
  tmbSpec: string | null;
  simProfile: string | null; // Lyporp slug, e.g. "warrior-fury"
  active: boolean;
}

export interface SimResult { simProfile: string; itemId: number; rating: Rating; gain: number; metric: Metric }
export interface WishlistEntry { character: string; itemId: number; rank: number; isOffspec: boolean }
export interface Received { character: string; itemId: number; receivedAt: string; awardWeight: number }
export interface Decision { itemId: number; contested: Contested; note: string | null; version: number }
export interface OrderEntry { itemId: number; position: number; character: string }
export interface TmbPrio { itemId: number; character: string; rank: number; isReceived: boolean }
export type StepKind = 'add' | 'move' | 'remove';
export interface ChecklistTick { itemId: number; kind: StepKind; character: string; targetPosition: number | null }

export interface Settings {
  raid: string;
  raidGroupName: string;
  simNeed: number; simIfFree: number;
  wlTop: number; wlMid: number; wlLow: number; wlOffspec: number;
  contestedAt: number; uncontestedAt: number;
  weightCap: number; weightFloor: number;
  pos1: number; pos2: number; pos3: number; posRest: number;
  aheadAt: number; behindAt: number;
}

export interface Snapshot {
  items: Item[];
  characters: Character[];
  simResults: SimResult[];
  wishlist: WishlistEntry[];
  received: Received[];
  decisions: Decision[];
  orders: OrderEntry[];
  tmbPrios: TmbPrio[];
  ticks: ChecklistTick[];
  settings: Settings;
  settingsVersion: number;
}

/** A loot order as edited in the UI: groups in rank order; a group of 2+ is a tie. */
export type OrderGroups = string[][];
```

- [ ] **Step 2: Write settings and names**

`src/core/settings.ts`:
```ts
import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  raid: 'Hyjal Summit',
  raidGroupName: '',
  simNeed: 1.0, simIfFree: 0.5,
  wlTop: 1.0, wlMid: 0.75, wlLow: 0.5, wlOffspec: 0.25,
  contestedAt: 3.0, uncontestedAt: 1.5,
  weightCap: 2.0, weightFloor: 0.1,
  pos1: 1.0, pos2: 0.5, pos3: 0.25, posRest: 0.10,
  aheadAt: 1.5, behindAt: 0.5,
};

export function mergeSettings(partial: Partial<Record<string, unknown>> | null | undefined): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (!partial) return out;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = partial[key];
    if (v === undefined) continue;
    if (typeof DEFAULT_SETTINGS[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) (out as any)[key] = v;
    if (typeof DEFAULT_SETTINGS[key] === 'string' && typeof v === 'string') (out as any)[key] = v;
  }
  return out;
}
```

`src/core/names.ts`:
```ts
/** Key used to compare character names: trimmed, lower case, realm suffix removed. */
export function nameKey(name: string): string {
  return name.trim().split('-')[0]!.toLowerCase();
}
```

- [ ] **Step 3: Write the test helper and failing index test**

`tests/core/helpers.ts` (used by all later core tests):
```ts
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Character, Item, Snapshot } from '../../src/core/types';

export function item(itemId: number, name = `Item ${itemId}`, extra: Partial<Item> = {}): Item {
  return { itemId, name, raid: 'Hyjal Summit', boss: 'Bandalar', slot: null, armorType: null, ilvl: null, quality: 'epic', tokenFor: null, isManual: false, ...extra };
}
export function char(name: string, simProfile: string | null = null, extra: Partial<Character> = {}): Character {
  return { name, class: 'warrior', tmbSpec: null, simProfile, active: true, ...extra };
}
export function snap(partial: Partial<Snapshot> = {}): Snapshot {
  return {
    items: [], characters: [], simResults: [], wishlist: [], received: [], decisions: [], orders: [],
    tmbPrios: [], ticks: [], settings: { ...DEFAULT_SETTINGS }, settingsVersion: 0, ...partial,
  };
}
```

`tests/core/index.test.ts`:
```ts
import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { mergeSettings, DEFAULT_SETTINGS } from '../../src/core/settings';
import { char, item, snap } from './helpers';

describe('mergeSettings', () => {
  test('fills defaults and ignores junk', () => {
    const s = mergeSettings({ pos2: 0.6, bogus: 1, simNeed: 'x' });
    expect(s.pos2).toBe(0.6);
    expect(s.simNeed).toBe(DEFAULT_SETTINGS.simNeed);
    expect((s as any).bogus).toBeUndefined();
  });
});

describe('buildIndex', () => {
  test('looks up by case-insensitive name', () => {
    const ix = buildIndex(snap({
      items: [item(1)],
      characters: [char('Velgah', 'mage-fire')],
      simResults: [{ simProfile: 'mage-fire', itemId: 1, rating: 'need', gain: 12, metric: 'dps' }],
      wishlist: [{ character: 'velgah', itemId: 1, rank: 2, isOffspec: false }],
      received: [{ character: 'VELGAH', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
    }));
    expect(ix.sim('mage-fire', 1)?.gain).toBe(12);
    expect(ix.wish('Velgah', 1)?.rank).toBe(2);
    expect(ix.hasReceived('velgah', 1)).toBe(true);
    expect(ix.char('VELGAH')?.name).toBe('Velgah');
    expect(ix.item(1)?.name).toBe('Item 1');
  });
});
```

Run: `npm run test:core -- index` → FAIL (module not found).

- [ ] **Step 4: Implement the index**

`src/core/index.ts`:
```ts
import { nameKey } from './names';
import type { Character, Decision, Item, OrderEntry, Received, SimResult, Snapshot, TmbPrio, WishlistEntry } from './types';

export interface Index {
  snapshot: Snapshot;
  item(id: number): Item | undefined;
  char(name: string): Character | undefined;
  activeChars: Character[];
  sim(profile: string, itemId: number): SimResult | undefined;
  wish(character: string, itemId: number): WishlistEntry | undefined;
  hasReceived(character: string, itemId: number): boolean;
  receivedOf(character: string): Received[];
  decision(itemId: number): Decision | undefined;
  orderOf(itemId: number): OrderEntry[];
  tmbPriosOf(itemId: number): TmbPrio[];
}

export function buildIndex(s: Snapshot): Index {
  const items = new Map(s.items.map((i) => [i.itemId, i]));
  const chars = new Map(s.characters.map((c) => [nameKey(c.name), c]));
  const sims = new Map(s.simResults.map((r) => [`${r.simProfile}|${r.itemId}`, r]));
  const wishes = new Map<string, WishlistEntry>();
  for (const w of s.wishlist) {
    const k = `${nameKey(w.character)}|${w.itemId}`;
    const prev = wishes.get(k);
    if (!prev || w.rank < prev.rank) wishes.set(k, w); // best rank wins if listed twice
  }
  const received = new Set(s.received.map((r) => `${nameKey(r.character)}|${r.itemId}`));
  const receivedBy = new Map<string, Received[]>();
  for (const r of s.received) {
    const k = nameKey(r.character);
    receivedBy.set(k, [...(receivedBy.get(k) ?? []), r]);
  }
  const decisions = new Map(s.decisions.map((d) => [d.itemId, d]));
  const orders = new Map<number, OrderEntry[]>();
  for (const o of s.orders) orders.set(o.itemId, [...(orders.get(o.itemId) ?? []), o]);
  const prios = new Map<number, TmbPrio[]>();
  for (const p of s.tmbPrios) prios.set(p.itemId, [...(prios.get(p.itemId) ?? []), p]);

  return {
    snapshot: s,
    item: (id) => items.get(id),
    char: (n) => chars.get(nameKey(n)),
    activeChars: s.characters.filter((c) => c.active),
    sim: (p, id) => sims.get(`${p}|${id}`),
    wish: (c, id) => wishes.get(`${nameKey(c)}|${id}`),
    hasReceived: (c, id) => received.has(`${nameKey(c)}|${id}`),
    receivedOf: (c) => receivedBy.get(nameKey(c)) ?? [],
    decision: (id) => decisions.get(id),
    orderOf: (id) => orders.get(id) ?? [],
    tmbPriosOf: (id) => prios.get(id) ?? [],
  };
}
```

- [ ] **Step 5: Run tests** → `npm run test:core -- index` PASS. Run `npm run typecheck` → 0 errors.

- [ ] **Step 6: Commit**
```bash
git add -A && git commit -m "feat(core): types, settings defaults, name keys, snapshot index"
```

---
### Task 2: CSV helpers and the TMB loot CSV parser

**Goal:** Parse TMB's public Forever loot CSV into `Item` rows, rejecting HTML (login pages) and wrong headers.

**Files:**
- Create: `src/core/parse/csv.ts`, `src/core/parse/errors.ts`, `src/core/parse/tmbLootCsv.ts`, `tests/core/csv.test.ts`, `tests/core/tmbLootCsv.test.ts`, `tests/fixtures/tmb-forever-loot.csv`

**Acceptance Criteria:**
- [ ] `parseCsv` handles quoted fields with commas, doubled quotes and CRLF; `toCsv` round-trips
- [ ] The real fixture parses to exactly 206 Hyjal Summit items (286 total) with no row errors
- [ ] HTML input throws `ImportError` mentioning "web page"; a wrong header throws naming the expected header

**Verify:** `npm run test:core -- csv tmbLootCsv` → all pass

**Steps:**

- [ ] **Step 1: Add the fixture**

```bash
mkdir -p tests/fixtures
cp /tmp/claude-1000/s/797710623597/scratchpad/tmbdl/forever.csv tests/fixtures/tmb-forever-loot.csv \
  || curl -sL https://thatsmybis.com/loot/table/forever/csv -o tests/fixtures/tmb-forever-loot.csv
head -1 tests/fixtures/tmb-forever-loot.csv   # expect: instance_name,source_name,item_name,item_quality,item_id,url
```
If the live download has a different item count than 286 / 206, update the two numbers in the test below to match the file (Forever loot is still being added) and note it in the commit message.

- [ ] **Step 2: Write failing tests**

`tests/core/csv.test.ts`:
```ts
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
```

`tests/core/tmbLootCsv.test.ts`:
```ts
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
```

Run: `npm run test:core -- csv tmbLootCsv` → FAIL (modules missing).

- [ ] **Step 3: Implement**

`src/core/parse/errors.ts`:
```ts
export class ImportError extends Error {}

export function looksLikeHtml(text: string): boolean {
  return /^\s*</.test(text);
}

export function rejectHtml(text: string, expected: string): void {
  if (looksLikeHtml(text)) {
    throw new ImportError(`This looks like a web page, not ${expected}. If it is TMB's login page, sign in to TMB and download the export again.`);
  }
}
```

`src/core/parse/csv.ts`:
```ts
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function cell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}
```

`src/core/parse/tmbLootCsv.ts`:
```ts
import type { Item } from '../types';
import { parseCsv } from './csv';
import { ImportError, rejectHtml } from './errors';

export const TMB_LOOT_HEADER = ['instance_name', 'source_name', 'item_name', 'item_quality', 'item_id', 'url'];

export function parseTmbLootCsv(text: string): { items: Item[]; errors: string[] } {
  rejectHtml(text, 'the TMB loot CSV');
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const header = rows[0]?.map((h) => h.trim());
  if (!header || TMB_LOOT_HEADER.some((h, i) => header[i] !== h)) {
    throw new ImportError(`Expected the TMB loot CSV header: ${TMB_LOOT_HEADER.join(',')}`);
  }
  const items: Item[] = [];
  const errors: string[] = [];
  rows.slice(1).forEach((r, i) => {
    if (r.length === 1 && r[0] === '') return; // blank line
    const [raid, boss, name, quality, id] = r;
    const itemId = Number(id);
    if (!raid || !boss || !name || !Number.isInteger(itemId) || itemId <= 0) {
      errors.push(`row ${i + 2}: missing field or bad item_id "${id ?? ''}"`);
      return;
    }
    items.push({ itemId, name, raid, boss, slot: null, armorType: null, ilvl: null, quality: quality || null, tokenFor: null, isManual: false });
  });
  return { items, errors };
}
```

- [ ] **Step 4: Run tests** → `npm run test:core -- csv tmbLootCsv` PASS.

- [ ] **Step 5: Commit**
```bash
git add -A && git commit -m "feat(core): CSV helpers and TMB loot CSV parser"
```

---

### Task 3: TMB characters-with-items parser and sim-profile guessing

**Goal:** Turn TMB's characters-with-items JSON into roster, wishlist, prio-snapshot and received rows for the configured raid group, and guess each raider's Lyporp sim profile.

**Files:**
- Create: `src/core/parse/tmbCharacters.ts`, `src/core/specMap.ts`, `tests/core/tmbCharacters.test.ts`, `tests/core/specMap.test.ts`, `tests/fixtures/tmb-characters.json`

**Acceptance Criteria:**
- [ ] Alts (`is_alt` true) and characters whose `raid_group_name` differs (case-insensitive) from the setting are skipped and counted; an empty setting keeps every non-alt
- [ ] Wishlist rows come from `wishlist[]` excluding `pivot.is_received`; rank = `pivot.order`; prios come from `prios[]` with `isReceived`; received rows come from `received[]` with `receivedAt` = date part of `pivot.received_at`
- [ ] `guessSimProfile('Warrior','Fury')` = `warrior-fury`; healers and unknowns return null
- [ ] HTML input throws `ImportError`; a non-array JSON throws naming the expected export

**Verify:** `npm run test:core -- tmbCharacters specMap` → all pass

**Steps:**

- [ ] **Step 1: Fixture** (hand-made to match the documented field names; Task 21 re-checks against a real export)

`tests/fixtures/tmb-characters.json`:
```json
[
  {
    "name": "Velgah", "class": "Mage", "spec": "Fire", "archetype": "DPS", "is_alt": 0, "raid_group_name": "Hyjal 20",
    "wishlist": [
      { "item_id": 278208, "name": "Seed of Eternity", "pivot": { "order": 1, "is_offspec": 0, "is_received": 0, "list_number": 1 } },
      { "item_id": 278519, "name": "Votive Ring", "pivot": { "order": 4, "is_offspec": 1, "is_received": 0, "list_number": 1 } },
      { "item_id": 278203, "name": "Moonwoven Leggings", "pivot": { "order": 2, "is_offspec": 0, "is_received": 1, "list_number": 1 } }
    ],
    "prios": [ { "item_id": 278208, "name": "Seed of Eternity", "pivot": { "order": 2, "is_received": 0 } } ],
    "received": [ { "item_id": 278203, "name": "Moonwoven Leggings", "pivot": { "received_at": "2026-12-12 21:14:03", "is_offspec": 0 } } ]
  },
  { "name": "Fuzzytooth", "class": "Hunter", "spec": "Marksmanship", "is_alt": false, "raid_group_name": "hyjal 20", "wishlist": [], "prios": [], "received": [] },
  { "name": "Bankalt", "class": "Mage", "spec": "Frost", "is_alt": 1, "raid_group_name": "Hyjal 20", "wishlist": [], "prios": [], "received": [] },
  { "name": "Tenman", "class": "Rogue", "spec": "Combat", "is_alt": 0, "raid_group_name": "Barrow A", "wishlist": [], "prios": [], "received": [] },
  { "name": "Healbot", "class": "Priest", "spec": "Holy", "is_alt": 0, "raid_group_name": "Hyjal 20", "wishlist": [], "prios": [], "received": [] }
]
```

- [ ] **Step 2: Failing tests**

`tests/core/specMap.test.ts`:
```ts
import { expect, test } from 'vitest';
import { guessSimProfile, SIM_PROFILES } from '../../src/core/specMap';

test.each([
  ['Warrior', 'Fury', 'warrior-fury'], ['Warrior', 'Arms', 'warrior-arms'], ['Warrior', 'Protection', 'warrior-protection'],
  ['Paladin', 'Retribution', 'paladin-retribution'], ['Paladin', 'Protection', 'paladin-protection'],
  ['Hunter', 'Marksmanship', 'hunter-ranged'], ['Hunter', 'Beast Mastery', 'hunter-ranged'], ['Hunter', 'Survival', 'hunter-ranged'],
  ['Rogue', 'Combat', 'rogue'], ['Rogue', 'Assassination', 'rogue-assassination'], ['Rogue', 'Subtlety', 'rogue-subtlety'],
  ['Priest', 'Shadow', 'priest-shadow'], ['Shaman', 'Elemental', 'shaman-elemental'], ['Shaman', 'Enhancement', 'shaman-enhancement'],
  ['Mage', 'Fire', 'mage-fire'], ['Mage', 'Frost', 'mage-frost'], ['Mage', 'Arcane', 'mage-fire'],
  ['Warlock', 'Destruction', 'warlock'], ['Druid', 'Balance', 'druid-balance'], ['Druid', 'Feral', 'druid-feral-cat'],
  ['Druid', 'Guardian', 'druid-feral-bear'],
])('%s %s → %s', (cls, spec, slug) => { expect(guessSimProfile(cls, spec)).toBe(slug); });

test('healers and unknowns get null', () => {
  expect(guessSimProfile('Priest', 'Holy')).toBeNull();
  expect(guessSimProfile('Druid', 'Restoration')).toBeNull();
  expect(guessSimProfile('Paladin', null)).toBeNull();
});
test('profile list has the 21 Lyporp slugs', () => { expect(SIM_PROFILES.length).toBe(21); });
```

`tests/core/tmbCharacters.test.ts`:
```ts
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
```

Run → FAIL.

- [ ] **Step 3: Implement**

`src/core/specMap.ts`:
```ts
export const SIM_PROFILES = [
  'warrior-fury', 'warrior-fury-2h', 'warrior-arms', 'warrior-protection',
  'paladin-retribution', 'paladin-protection',
  'hunter-weave', 'hunter-melee', 'hunter-ranged',
  'rogue', 'rogue-assassination', 'rogue-subtlety',
  'priest-shadow', 'shaman-elemental', 'shaman-enhancement',
  'mage-fire', 'mage-frost', 'warlock',
  'druid-balance', 'druid-feral-cat', 'druid-feral-bear',
] as const;

const MAP: Record<string, Record<string, string | null>> = {
  warrior: { fury: 'warrior-fury', arms: 'warrior-arms', protection: 'warrior-protection' },
  paladin: { retribution: 'paladin-retribution', protection: 'paladin-protection', holy: null },
  hunter: { marksmanship: 'hunter-ranged', 'beast mastery': 'hunter-ranged', survival: 'hunter-ranged' },
  rogue: { combat: 'rogue', assassination: 'rogue-assassination', subtlety: 'rogue-subtlety' },
  priest: { shadow: 'priest-shadow', holy: null, discipline: null },
  shaman: { elemental: 'shaman-elemental', enhancement: 'shaman-enhancement', restoration: null },
  mage: { fire: 'mage-fire', frost: 'mage-frost', arcane: 'mage-fire' },
  warlock: { destruction: 'warlock', affliction: 'warlock', demonology: 'warlock' },
  druid: { balance: 'druid-balance', feral: 'druid-feral-cat', 'feral cat': 'druid-feral-cat', guardian: 'druid-feral-bear', 'feral bear': 'druid-feral-bear', restoration: null },
};

/** Best-guess Lyporp sim page for a TMB class/spec. Officers can override it on the Roster screen. */
export function guessSimProfile(cls: string, spec: string | null): string | null {
  if (!spec) return null;
  return MAP[cls.trim().toLowerCase()]?.[spec.trim().toLowerCase()] ?? null;
}
```

`src/core/parse/tmbCharacters.ts`:
```ts
import { guessSimProfile } from '../specMap';
import type { Character, TmbPrio, WishlistEntry } from '../types';
import { ImportError, rejectHtml } from './errors';

export interface ParsedReceived { character: string; itemId: number; receivedAt: string }
export interface ParsedCharacters {
  characters: Character[];
  wishlist: WishlistEntry[];
  prios: TmbPrio[];
  received: ParsedReceived[];
  skipped: { alts: number; otherGroups: number };
  errors: string[];
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1';

export function parseTmbCharacters(text: string, raidGroupName: string): ParsedCharacters {
  rejectHtml(text, "TMB's characters-with-items JSON export");
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ImportError("Expected TMB's characters-with-items JSON export (file is not valid JSON)."); }
  if (!Array.isArray(data)) throw new ImportError("Expected TMB's characters-with-items JSON export (a list of characters).");

  const out: ParsedCharacters = { characters: [], wishlist: [], prios: [], received: [], skipped: { alts: 0, otherGroups: 0 }, errors: [] };
  const group = raidGroupName.trim().toLowerCase();

  data.forEach((c: any, i: number) => {
    if (!c || typeof c.name !== 'string' || typeof c.class !== 'string') { out.errors.push(`character ${i + 1}: missing name or class`); return; }
    if (truthy(c.is_alt)) { out.skipped.alts++; return; }
    if (group && String(c.raid_group_name ?? '').trim().toLowerCase() !== group) { out.skipped.otherGroups++; return; }
    const name: string = c.name;
    const spec: string | null = typeof c.spec === 'string' && c.spec ? c.spec : null;
    out.characters.push({ name, class: c.class.toLowerCase(), tmbSpec: spec, simProfile: guessSimProfile(c.class, spec), active: true });
    for (const w of c.wishlist ?? []) {
      if (truthy(w?.pivot?.is_received)) continue;
      const itemId = Number(w?.item_id), rank = Number(w?.pivot?.order);
      if (!itemId || !rank) { out.errors.push(`${name}: bad wishlist entry`); continue; }
      out.wishlist.push({ character: name, itemId, rank, isOffspec: truthy(w.pivot.is_offspec) });
    }
    for (const p of c.prios ?? []) {
      const itemId = Number(p?.item_id), rank = Number(p?.pivot?.order);
      if (!itemId || !rank) { out.errors.push(`${name}: bad prio entry`); continue; }
      out.prios.push({ character: name, itemId, rank, isReceived: truthy(p.pivot.is_received) });
    }
    for (const r of c.received ?? []) {
      const itemId = Number(r?.item_id), at = String(r?.pivot?.received_at ?? '');
      if (!itemId || !/^\d{4}-\d{2}-\d{2}/.test(at)) { out.errors.push(`${name}: bad received entry`); continue; }
      out.received.push({ character: name, itemId, receivedAt: at.slice(0, 10) });
    }
  });
  return out;
}
```

- [ ] **Step 4: Run tests** → PASS. **Step 5: Commit**
```bash
git add -A && git commit -m "feat(core): TMB characters parser and sim profile guessing"
```

---
### Task 4: Lyporp sim parser (HTML pages and JSON)

**Goal:** Turn Lyporp's per-spec loot-sim pages (or a JSON export, if he provides one) into `SimResult` rows plus item details (slot, armor, ilvl, token name, boss).

**Files:**
- Create: `src/core/parse/lyporpSims.ts`, `tests/core/lyporpSims.test.ts`, `tests/fixtures/lyporp-warrior-fury.html`

**Acceptance Criteria:**
- [ ] The saved warrior-fury page parses to 285 unique items: 10 need, 24 if_free, 251 pass, metric `dps`
- [ ] "Shoulders of Glory" (280903) parses as need, gain 19.6, slot "Shoulder", armor "plate", ilvl 70, token "Corrupted Pauldrons of the Harbinger", boss "Kathris the Haunted", raid "Hyjal Summit"
- [ ] "Riptide Pendant" (278933) parses as if_free, gain 4.8, slot "Neck", armor null, token null
- [ ] HTML entities in names are decoded; the JSON format below parses to the same shapes
- [ ] A page with no `ls-item` blocks throws `ImportError`

**Verify:** `npm run test:core -- lyporpSims` → all pass

**Steps:**

- [ ] **Step 1: Fixture**
```bash
cp /tmp/claude-1000/s/797710623597/scratchpad/fury-fixture.html tests/fixtures/lyporp-warrior-fury.html \
  || curl -sL -A "Mozilla/5.0" https://lyporp.com/cringe/loot-sims/warrior-fury -o tests/fixtures/lyporp-warrior-fury.html
```
If the page was re-downloaded and the counts differ, update the counts in the test to the new page's counts (verify by eye on the live page) and say so in the commit.

Page structure the parser relies on (one block per item; an item can appear more than once on a page, keep the first):
```html
<div class="ls-big">+85.1 DPS<small>...</small></div>
<details class="ls-item"><summary><span class="ls-name">Shoulders of Glory</span><span class="ls-v"><span class="ls-d ls-up">+19.6<small>worth in best gear</small></span><span class="ls-chip ls-need">Need</span></span><span class="ls-src">Corrupted Pauldrons of the Harbinger token · Kathris the Haunted · Hyjal Summit</span></summary><div class="ls-det"><p><b>Shoulder · plate</b>, item level 70 · ... <a href="https://www.wowhead.com/forever/item=280903" ...
```
Chip classes: `ls-need` → need, `ls-maybe` → if_free, `ls-pass` → pass.

JSON format to request from Lyporp (same data, machine-readable):
```json
{ "profiles": { "warrior-fury": { "metric": "dps", "items": [
  { "itemId": 280903, "name": "Shoulders of Glory", "rating": "need", "gain": 19.6, "slot": "Shoulder", "armorType": "plate",
    "ilvl": 70, "token": "Corrupted Pauldrons of the Harbinger", "boss": "Kathris the Haunted", "raid": "Hyjal Summit" } ] } } }
```

- [ ] **Step 2: Failing tests**

`tests/core/lyporpSims.test.ts`:
```ts
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseLyporpHtml, parseLyporpJson } from '../../src/core/parse/lyporpSims';

const html = readFileSync('tests/fixtures/lyporp-warrior-fury.html', 'utf8');

test('parses the warrior-fury page', () => {
  const r = parseLyporpHtml(html, 'warrior-fury');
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
```
Run → FAIL.

- [ ] **Step 3: Implement**

`src/core/parse/lyporpSims.ts`:
```ts
import type { Metric, Rating, SimResult } from '../types';
import { ImportError } from './errors';

export interface SimItemInfo {
  itemId: number; name: string; slot: string | null; armorType: string | null; ilvl: number | null;
  token: string | null; boss: string | null; raid: string | null;
}
export interface ParsedSims { results: SimResult[]; itemInfo: SimItemInfo[]; errors: string[] }

const CHIP: Record<string, Rating> = { need: 'need', maybe: 'if_free', pass: 'pass' };

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();
}

function parseSource(src: string): Pick<SimItemInfo, 'token' | 'boss' | 'raid'> {
  const parts = src.split(' · ').map((p) => p.trim()).filter(Boolean);
  let token: string | null = null;
  if (parts[0]?.endsWith(' token')) token = parts.shift()!.slice(0, -' token'.length);
  const raid = parts.length >= 1 ? parts[parts.length - 1]! : null;
  const boss = parts.length >= 2 ? parts[parts.length - 2]! : null;
  return { token, boss, raid };
}

function parseSlot(b: string): Pick<SimItemInfo, 'slot' | 'armorType'> {
  const [slot, armor] = b.split(' · ').map((x) => x.trim());
  return { slot: slot || null, armorType: armor || null };
}

export function parseLyporpHtml(html: string, simProfile: string): ParsedSims {
  const metricMatch = /class="ls-big">\s*[+-]?[\d.]+\s*(DPS|TPS)/.exec(html);
  const metric: Metric = metricMatch?.[1] === 'TPS' ? 'tps' : 'dps';
  const blocks = html.split('<details class="ls-item">').slice(1).map((b) => b.split('</details>')[0]!);
  if (blocks.length === 0) throw new ImportError(`The ${simProfile} page has no simmed items. Has the loot-sims page layout changed?`);

  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  const seen = new Set<number>();
  blocks.forEach((b, i) => {
    const id = Number(/item=(\d+)/.exec(b)?.[1]);
    const name = /<span class="ls-name">([^<]*)<\/span>/.exec(b)?.[1];
    const gain = Number(/<span class="ls-d[^"]*">\s*([+-]?[\d.]+)/.exec(b)?.[1]);
    const chip = /ls-chip ls-(\w+)/.exec(b)?.[1];
    const rating = chip ? CHIP[chip] : undefined;
    if (!id || !name || !rating || !Number.isFinite(gain)) { out.errors.push(`${simProfile}: item block ${i + 1} could not be read`); return; }
    if (seen.has(id)) return;
    seen.add(id);
    const src = decode(/<span class="ls-src">([^<]*)<\/span>/.exec(b)?.[1] ?? '');
    const slotText = decode(/<div class="ls-det"><p><b>([^<]*)<\/b>/.exec(b)?.[1] ?? '');
    const ilvl = Number(/item level (\d+)/.exec(b)?.[1]) || null;
    out.results.push({ simProfile, itemId: id, rating, gain, metric });
    out.itemInfo.push({ itemId: id, name: decode(name), ...parseSlot(slotText), ilvl, ...parseSource(src) });
  });
  return out;
}

export function parseLyporpJson(text: string): ParsedSims {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new ImportError('Expected the loot-sims JSON export (file is not valid JSON).'); }
  if (!data || typeof data.profiles !== 'object') throw new ImportError('Expected the loot-sims JSON export with a "profiles" object.');
  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  const infoSeen = new Set<number>();
  for (const [simProfile, p] of Object.entries<any>(data.profiles)) {
    const metric: Metric = p?.metric === 'tps' ? 'tps' : 'dps';
    for (const it of p?.items ?? []) {
      const rating = (['need', 'if_free', 'pass'] as const).find((r) => r === it?.rating);
      if (!Number.isInteger(it?.itemId) || !rating || typeof it.gain !== 'number') { out.errors.push(`${simProfile}: bad item entry`); continue; }
      out.results.push({ simProfile, itemId: it.itemId, rating, gain: it.gain, metric });
      if (!infoSeen.has(it.itemId)) {
        infoSeen.add(it.itemId);
        out.itemInfo.push({ itemId: it.itemId, name: String(it.name ?? ''), slot: it.slot ?? null, armorType: it.armorType ?? null, ilvl: it.ilvl ?? null, token: it.token ?? null, boss: it.boss ?? null, raid: it.raid ?? null });
      }
    }
  }
  return out;
}
```

- [ ] **Step 4: Run tests** → PASS. **Step 5: Commit**
```bash
git add -A && git commit -m "feat(core): Lyporp loot-sim page and JSON parsers"
```

---

### Task 5: Demand and contested scoring

**Goal:** Compute each raider's demand for an item, the item's contested score, the suggestion (contested / borderline / uncontested), the effective contested state, the "needs discussion" flag, and the per-item want list.

**Files:**
- Create: `src/core/score.ts`, `tests/core/score.test.ts`

**Acceptance Criteria:**
- [ ] demand = max(sim weight, wishlist weight); off-spec always `wlOffspec`; rank 1-3 / 4-10 / 11+ map to wlTop / wlMid / wlLow
- [ ] A raider who received the item, or is inactive, adds no demand
- [ ] For a token, a raider's demand is the max over the token id and each `tokenFor` piece id
- [ ] Suggestion thresholds: score ≥ contestedAt → contested; ≤ uncontestedAt → uncontested; else borderline. Effective contested: decision yes/no wins; auto → yes only when the suggestion is contested
- [ ] needsDiscussion is true when an active, not-received raider has sim need/if_free and no wishlist entry, or a wishlist entry and sim pass

**Verify:** `npm run test:core -- score` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/core/score.test.ts`:
```ts
import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { contestedScore, effectiveContested, needsDiscussion, raiderDemand, suggestion, wants } from '../../src/core/score';
import type { SimResult, WishlistEntry } from '../../src/core/types';
import { char, item, snap } from './helpers';

const sim = (p: string, itemId: number, rating: SimResult['rating'], gain = 10): SimResult => ({ simProfile: p, itemId, rating, gain, metric: 'dps' });
const wl = (character: string, itemId: number, rank: number, isOffspec = false): WishlistEntry => ({ character, itemId, rank, isOffspec });

describe('raiderDemand', () => {
  const base = { items: [item(1)], characters: [char('A', 'p'), char('B', 'p'), char('C', null), char('D', null)] };
  test('max of sim and wishlist weights', () => {
    const ix = buildIndex(snap({ ...base, simResults: [sim('p', 1, 'if_free')], wishlist: [wl('A', 1, 2), wl('C', 1, 5), wl('D', 1, 12)] }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('A')!).demand).toBe(1.0);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('B')!).demand).toBe(0.5);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('C')!).demand).toBe(0.75);
    expect(raiderDemand(ix, ix.item(1)!, ix.char('D')!).demand).toBe(0.5);
  });
  test('off-spec ignores rank', () => {
    const ix = buildIndex(snap({ ...base, wishlist: [wl('C', 1, 1, true)] }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('C')!).demand).toBe(0.25);
  });
  test('received and inactive raiders add nothing', () => {
    const ix = buildIndex(snap({
      items: [item(1)], characters: [char('A', 'p'), char('B', 'p', { active: false })], simResults: [sim('p', 1, 'need')],
      received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
    }));
    expect(raiderDemand(ix, ix.item(1)!, ix.char('A')!).demand).toBe(0);
    expect(contestedScore(ix, ix.item(1)!)).toBe(0);
  });
  test('token demand is the max over its pieces', () => {
    const ix = buildIndex(snap({
      items: [item(100, 'Token', { tokenFor: [11, 12] })], characters: [char('A', 'warrior-fury')],
      simResults: [sim('warrior-fury', 11, 'if_free'), sim('warrior-fury', 12, 'need')],
    }));
    const d = raiderDemand(ix, ix.item(100)!, ix.char('A')!);
    expect(d.demand).toBe(1.0);
    expect(d.sim?.itemId).toBe(12);
  });
});

describe('contested', () => {
  const s = snap({
    items: [item(1), item(2), item(3)],
    characters: ['A', 'B', 'C'].map((n) => char(n, 'p')),
    simResults: [
      ...['A', 'B', 'C'].map(() => sim('p', 1, 'need')),
      sim('p', 2, 'need'), sim('p', 3, 'if_free'),
    ],
  });
  // every raider shares profile p, so each sim row counts once per raider
  test('scores and suggestions', () => {
    const ix = buildIndex(s);
    expect(contestedScore(ix, ix.item(1)!)).toBe(3);
    expect(suggestion(ix, ix.item(1)!)).toBe('contested');
    expect(contestedScore(ix, ix.item(2)!)).toBe(3);
    expect(contestedScore(ix, ix.item(3)!)).toBe(1.5);
    expect(suggestion(ix, ix.item(3)!)).toBe('uncontested');
  });
  test('decisions override auto', () => {
    const ix = buildIndex({ ...s, decisions: [{ itemId: 1, contested: 'no', note: null, version: 1 }, { itemId: 3, contested: 'yes', note: null, version: 1 }] });
    expect(effectiveContested(ix, ix.item(1)!)).toBe(false);
    expect(effectiveContested(ix, ix.item(3)!)).toBe(true);
    expect(effectiveContested(ix, ix.item(2)!)).toBe(true);
  });
  test('borderline under auto is not contested', () => {
    const ix = buildIndex(snap({ items: [item(1)], characters: [char('A', 'p'), char('B', 'p')], simResults: [sim('p', 1, 'need')] }));
    expect(contestedScore(ix, ix.item(1)!)).toBe(2);
    expect(suggestion(ix, ix.item(1)!)).toBe('borderline');
    expect(effectiveContested(ix, ix.item(1)!)).toBe(false);
  });
});

describe('needsDiscussion and wants', () => {
  test('flags sim/wishlist disagreement both ways', () => {
    const ix = buildIndex(snap({
      items: [item(1), item(2), item(3)], characters: [char('A', 'p')],
      simResults: [sim('p', 1, 'need'), sim('p', 2, 'pass'), sim('p', 3, 'need')],
      wishlist: [wl('A', 2, 1), wl('A', 3, 1)],
    }));
    expect(needsDiscussion(ix, ix.item(1)!)).toBe(true);
    expect(needsDiscussion(ix, ix.item(2)!)).toBe(true);
    expect(needsDiscussion(ix, ix.item(3)!)).toBe(false);
  });
  test('wants lists raiders with demand, highest first', () => {
    const ix = buildIndex(snap({ items: [item(1)], characters: [char('A', 'p'), char('B', null)], simResults: [sim('p', 1, 'if_free')], wishlist: [wl('B', 1, 1)] }));
    expect(wants(ix, ix.item(1)!).map((w) => [w.character.name, w.demand])).toEqual([['B', 1], ['A', 0.5]]);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/core/score.ts`:
```ts
import type { Index } from './index';
import type { Character, Item, SimResult, WishlistEntry } from './types';

export interface Demand { character: Character; demand: number; sim?: SimResult; wish?: WishlistEntry }
export type Suggestion = 'contested' | 'borderline' | 'uncontested';

const RATING_RANK = { pass: 0, if_free: 1, need: 2 } as const;

function relatedIds(it: Item): number[] {
  return [it.itemId, ...(it.tokenFor ?? [])];
}

export function raiderDemand(ix: Index, it: Item, c: Character): Demand {
  const s = ix.snapshot.settings;
  const out: Demand = { character: c, demand: 0 };
  if (!c.active || ix.hasReceived(c.name, it.itemId)) return out;
  for (const id of relatedIds(it)) {
    const sim = c.simProfile ? ix.sim(c.simProfile, id) : undefined;
    const wish = ix.wish(c.name, id);
    const simW = sim?.rating === 'need' ? s.simNeed : sim?.rating === 'if_free' ? s.simIfFree : 0;
    const wlW = !wish ? 0 : wish.isOffspec ? s.wlOffspec : wish.rank <= 3 ? s.wlTop : wish.rank <= 10 ? s.wlMid : s.wlLow;
    out.demand = Math.max(out.demand, simW, wlW);
    if (sim && (!out.sim || RATING_RANK[sim.rating] > RATING_RANK[out.sim.rating] || (sim.rating === out.sim.rating && sim.gain > out.sim.gain))) out.sim = sim;
    if (wish && (!out.wish || wish.rank < out.wish.rank)) out.wish = wish;
  }
  return out;
}

export function wants(ix: Index, it: Item): Demand[] {
  return ix.activeChars
    .map((c) => raiderDemand(ix, it, c))
    .filter((d) => d.demand > 0)
    .sort((a, b) => b.demand - a.demand || (b.sim?.gain ?? 0) - (a.sim?.gain ?? 0) || a.character.name.localeCompare(b.character.name));
}

export function contestedScore(ix: Index, it: Item): number {
  return ix.activeChars.reduce((sum, c) => sum + raiderDemand(ix, it, c).demand, 0);
}

export function suggestion(ix: Index, it: Item): Suggestion {
  const s = ix.snapshot.settings;
  const score = contestedScore(ix, it);
  if (score >= s.contestedAt) return 'contested';
  if (score <= s.uncontestedAt) return 'uncontested';
  return 'borderline';
}

export function effectiveContested(ix: Index, it: Item): boolean {
  const d = ix.decision(it.itemId);
  if (d?.contested === 'yes') return true;
  if (d?.contested === 'no') return false;
  return suggestion(ix, it) === 'contested';
}

export function needsDiscussion(ix: Index, it: Item): boolean {
  // Judged across the token and its pieces together: a wishlisted token with a simmed piece is not a disagreement.
  return ix.activeChars.some((c) => {
    if (ix.hasReceived(c.name, it.itemId)) return false;
    const d = raiderDemand(ix, it, c);
    if (d.sim && d.sim.rating !== 'pass' && !d.wish) return true;
    if (d.wish && d.sim?.rating === 'pass') return true;
    return false;
  });
}
```

- [ ] **Step 3: Run tests** → PASS. **Step 4: Commit**
```bash
git add -A && git commit -m "feat(core): demand and contested scoring"
```

---
### Task 6: Effective positions and fairness

**Goal:** Convert between stored order rows and groups, compute effective (re-ranked) orders, and compute every raider's fairness score, the roster average, outliers, and what-if deltas.

**Files:**
- Create: `src/core/positions.ts`, `src/core/fairness.ts`, `tests/core/positions.test.ts`, `tests/core/fairness.test.ts`

**Acceptance Criteria:**
- [ ] `entriesFromGroups([[A,B],[C]])` stores positions 1,1,3 (competition ranking); `groupsFromEntries` reverses it
- [ ] `effectiveOrder` drops received, inactive and unknown raiders and re-ranks; old #2 becomes #1 once #1 has received
- [ ] Position value = contention weight × position weight; a tie spanning k..m averages those weights; contention weight = clamp(score / contestedAt, weightFloor, weightCap)
- [ ] Received items add `pos1 × awardWeight`; only contested items with orders contribute positions
- [ ] Ahead = score > aheadAt × average; behind = score < behindAt × average; average over active raiders
- [ ] `whatIf` returns only raiders whose score changes, with before and after

**Verify:** `npm run test:core -- positions fairness` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/core/positions.test.ts`:
```ts
import { expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { effectiveOrder, entriesFromGroups, groupsFromEntries } from '../../src/core/positions';
import { char, item, snap } from './helpers';

test('competition ranking round-trip', () => {
  const e = entriesFromGroups(7, [['A', 'B'], ['C'], ['D']]);
  expect(e.map((x) => [x.character, x.position])).toEqual([['A', 1], ['B', 1], ['C', 3], ['D', 4]]);
  expect(groupsFromEntries(e)).toEqual([['A', 'B'], ['C'], ['D']]);
});

test('effective order skips received, inactive and unknown raiders', () => {
  const ix = buildIndex(snap({
    items: [item(1)],
    characters: [char('A'), char('B'), char('C', null, { active: false }), char('D')],
    orders: entriesFromGroups(1, [['A'], ['B', 'C'], ['Ghost'], ['D']]),
    received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1 }],
  }));
  expect(effectiveOrder(ix, 1)).toEqual([{ position: 1, characters: ['B'] }, { position: 2, characters: ['D'] }]);
});
```

`tests/core/fairness.test.ts`:
```ts
import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { contentionWeight, fairness, positionWeight, whatIf } from '../../src/core/fairness';
import { entriesFromGroups } from '../../src/core/positions';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Snapshot } from '../../src/core/types';
import { char, item, snap } from './helpers';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

function three(groups: string[][], extra: Partial<Snapshot> = {}): Snapshot {
  // A, B, C all "need" item 1 → score 3 → contention weight 1.0 → auto-contested
  return snap({
    items: [item(1)],
    characters: [char('A', 'p'), char('B', 'p'), char('C', 'p')],
    simResults: [{ simProfile: 'p', itemId: 1, rating: 'need', gain: 10, metric: 'dps' }],
    orders: entriesFromGroups(1, groups),
    ...extra,
  });
}

describe('weights', () => {
  test('position weight averages ties', () => {
    close(positionWeight(1, 1, DEFAULT_SETTINGS), 1);
    close(positionWeight(1, 2, DEFAULT_SETTINGS), 0.75);
    close(positionWeight(3, 3, DEFAULT_SETTINGS), (0.25 + 0.1 + 0.1) / 3);
  });
  test('contention weight is clamped', () => {
    const ix = buildIndex(three([['A']]));
    close(contentionWeight(ix, ix.item(1)!), 1);
    const empty = buildIndex(snap({ items: [item(2)] }));
    close(contentionWeight(empty, empty.item(2)!), 0.1);
  });
});

describe('fairness', () => {
  test('scores, average and outliers', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']])));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x]));
    close(by.A!.score, 1); close(by.B!.score, 0.5); close(by.C!.score, 0.25);
    close(r.average, 1.75 / 3);
    expect(r.ahead).toEqual(['A']);
    expect(r.behind).toEqual(['C']);
    expect(by.A!).toMatchObject({ firsts: 1, seconds: 0, top3: 1, wants: 1, received: 0 });
  });
  test('ties share weight', () => {
    const r = fairness(buildIndex(three([['A', 'B'], ['C']])));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 0.75); close(by.B!, 0.75); close(by.C!, 0.25);
  });
  test('received counts pos1 x awardWeight and the order moves up', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']], {
      received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1.2 }],
      decisions: [{ itemId: 1, contested: 'yes', note: null, version: 1 }],
    })));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 1.2);
    close(by.B!, 2 / 3);       // score now 2 (A received) → weight 2/3, B is effective #1
    close(by.C!, (2 / 3) * 0.5);
  });
  test('uncontested items do not count positions', () => {
    const r = fairness(buildIndex(three([['A']], { decisions: [{ itemId: 1, contested: 'no', note: null, version: 1 }] })));
    expect(r.raiders.every((x) => x.score === 0)).toBe(true);
  });
  test('whatIf reports changed raiders only', () => {
    const s = three([['A'], ['B'], ['C']]);
    const d = whatIf(s, 1, [['C'], ['B'], ['A']]);
    expect(d.map((x) => x.name).sort()).toEqual(['A', 'C']);
    const c = d.find((x) => x.name === 'C')!;
    close(c.before, 0.25); close(c.after, 1);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/core/positions.ts`:
```ts
import type { Index } from './index';
import { nameKey } from './names';
import type { OrderEntry, OrderGroups } from './types';

export interface RankedGroup { position: number; characters: string[] }

export function entriesFromGroups(itemId: number, groups: OrderGroups): OrderEntry[] {
  const out: OrderEntry[] = [];
  let position = 1;
  for (const g of groups) {
    if (g.length === 0) continue;
    for (const character of g) out.push({ itemId, position, character });
    position += g.length;
  }
  return out;
}

export function groupsFromEntries(entries: OrderEntry[]): OrderGroups {
  const byPos = new Map<number, string[]>();
  for (const e of [...entries].sort((a, b) => a.position - b.position)) byPos.set(e.position, [...(byPos.get(e.position) ?? []), e.character]);
  return [...byPos.keys()].sort((a, b) => a - b).map((p) => byPos.get(p)!);
}

export function rank(groups: OrderGroups): RankedGroup[] {
  const out: RankedGroup[] = [];
  let position = 1;
  for (const g of groups) {
    if (g.length === 0) continue;
    out.push({ position, characters: g });
    position += g.length;
  }
  return out;
}

/** Stored order minus received, inactive and unknown raiders, re-ranked. Uses the given groups if provided (what-if). */
export function effectiveOrder(ix: Index, itemId: number, groups?: OrderGroups): RankedGroup[] {
  const source = groups ?? groupsFromEntries(ix.orderOf(itemId));
  const kept = source.map((g) => g.filter((n) => {
    const c = ix.char(n);
    return !!c && c.active && !ix.hasReceived(n, itemId);
  }).map((n) => ix.char(n)!.name));
  const seen = new Set<string>();
  const deduped = kept.map((g) => g.filter((n) => { const k = nameKey(n); if (seen.has(k)) return false; seen.add(k); return true; }));
  return rank(deduped);
}
```

`src/core/fairness.ts`:
```ts
import { buildIndex, type Index } from './index';
import { effectiveOrder } from './positions';
import { contestedScore, effectiveContested, raiderDemand } from './score';
import type { Item, OrderGroups, Settings, Snapshot } from './types';
import { nameKey } from './names';

export interface PositionValue { itemId: number; position: number; tieSize: number; value: number }
export interface RaiderFairness {
  name: string; score: number; firsts: number; seconds: number; top3: number; wants: number; received: number;
  positions: PositionValue[];
}
export interface FairnessReport { raiders: RaiderFairness[]; average: number; ahead: string[]; behind: string[] }

function weightAt(p: number, s: Settings): number {
  return p === 1 ? s.pos1 : p === 2 ? s.pos2 : p === 3 ? s.pos3 : s.posRest;
}

export function positionWeight(position: number, tieSize: number, s: Settings): number {
  let sum = 0;
  for (let p = position; p < position + tieSize; p++) sum += weightAt(p, s);
  return sum / tieSize;
}

export function contentionWeight(ix: Index, it: Item): number {
  const s = ix.snapshot.settings;
  return Math.min(s.weightCap, Math.max(s.weightFloor, contestedScore(ix, it) / s.contestedAt));
}

export function fairness(ix: Index, override?: { itemId: number; groups: OrderGroups }): FairnessReport {
  const s = ix.snapshot.settings;
  const rows = new Map<string, RaiderFairness>();
  for (const c of ix.activeChars) rows.set(nameKey(c.name), { name: c.name, score: 0, firsts: 0, seconds: 0, top3: 0, wants: 0, received: 0, positions: [] });

  for (const it of ix.snapshot.items) {
    if (!effectiveContested(ix, it)) continue;
    for (const c of ix.activeChars) if (raiderDemand(ix, it, c).demand > 0) rows.get(nameKey(c.name))!.wants++;
    const groups = override?.itemId === it.itemId ? override.groups : undefined;
    const order = effectiveOrder(ix, it.itemId, groups);
    if (order.length === 0) continue;
    const cw = contentionWeight(ix, it);
    for (const g of order) {
      const value = cw * positionWeight(g.position, g.characters.length, s);
      for (const n of g.characters) {
        const r = rows.get(nameKey(n));
        if (!r) continue;
        r.score += value;
        r.positions.push({ itemId: it.itemId, position: g.position, tieSize: g.characters.length, value });
        if (g.position === 1) r.firsts++;
        if (g.position === 2) r.seconds++;
        if (g.position <= 3) r.top3++;
      }
    }
  }
  for (const rec of ix.snapshot.received) {
    if (!ix.item(rec.itemId)) continue;
    const r = rows.get(nameKey(rec.character));
    if (!r) continue;
    r.score += s.pos1 * rec.awardWeight;
    r.received++;
  }
  const raiders = [...rows.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const average = raiders.length ? raiders.reduce((t, r) => t + r.score, 0) / raiders.length : 0;
  return {
    raiders, average,
    ahead: average > 0 ? raiders.filter((r) => r.score > s.aheadAt * average).map((r) => r.name) : [],
    behind: average > 0 ? raiders.filter((r) => r.score < s.behindAt * average).map((r) => r.name) : [],
  };
}

export interface FairnessDelta { name: string; before: number; after: number }

export function whatIf(snapshot: Snapshot, itemId: number, groups: OrderGroups): FairnessDelta[] {
  const ix = buildIndex(snapshot);
  const before = fairness(ix);
  const after = fairness(ix, { itemId, groups });
  const b = new Map(before.raiders.map((r) => [r.name, r.score]));
  return after.raiders
    .map((r) => ({ name: r.name, before: b.get(r.name) ?? 0, after: r.score }))
    .filter((d) => Math.abs(d.after - d.before) > 1e-9);
}
```

- [ ] **Step 3: Run tests** → PASS. **Step 4: Commit**
```bash
git add -A && git commit -m "feat(core): effective positions, fairness scores and what-if"
```

---

### Task 7: Suggested starting order

**Goal:** Produce a starting loot order for a contested item: raiders with demand, sorted by demand (high), fairness score (low), sim gain (high), then name.

**Files:**
- Create: `src/core/suggest.ts`, `tests/core/suggest.test.ts`

**Acceptance Criteria:**
- [ ] Only active, not-received raiders with demand > 0 appear, one per group (no ties)
- [ ] Equal demand breaks by lower fairness score first, then higher sim gain, then name

**Verify:** `npm run test:core -- suggest` → all pass

**Steps:**

- [ ] **Step 1: Failing test**

`tests/core/suggest.test.ts`:
```ts
import { expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { entriesFromGroups } from '../../src/core/positions';
import { suggestOrder } from '../../src/core/suggest';
import { char, item, snap } from './helpers';

test('orders by demand, then fairness, then gain', () => {
  const ix = buildIndex(snap({
    items: [item(1), item(2)],
    characters: [char('A', 'p'), char('B', 'q'), char('C', null), char('D', 'p')],
    simResults: [
      { simProfile: 'p', itemId: 1, rating: 'need', gain: 5, metric: 'dps' },
      { simProfile: 'q', itemId: 1, rating: 'need', gain: 9, metric: 'dps' },
      { simProfile: 'p', itemId: 2, rating: 'need', gain: 1, metric: 'dps' },
      { simProfile: 'q', itemId: 2, rating: 'need', gain: 1, metric: 'dps' },
    ],
    wishlist: [{ character: 'C', itemId: 1, rank: 8, isOffspec: false }, { character: 'C', itemId: 2, rank: 1, isOffspec: false }],
    decisions: [{ itemId: 2, contested: 'yes', note: null, version: 1 }],
    orders: entriesFromGroups(2, [['A']]),     // A already #1 on item 2, so A is "ahead" of D
    received: [],
  }));
  // demand on item 1: A 1, B 1, D 1, C 0.75. A and D share profile p (gain 5); B gain 9.
  // fairness: A has value from item 2; B and D have 0 → B, D before A; B before D on gain.
  expect(suggestOrder(ix, 1)).toEqual([['B'], ['D'], ['A'], ['C']]);
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/core/suggest.ts`:
```ts
import type { Index } from './index';
import { fairness } from './fairness';
import { wants } from './score';
import type { OrderGroups } from './types';

export function suggestOrder(ix: Index, itemId: number): OrderGroups {
  const it = ix.item(itemId);
  if (!it) return [];
  const scores = new Map(fairness(ix).raiders.map((r) => [r.name, r.score]));
  return wants(ix, it)
    .sort((a, b) =>
      b.demand - a.demand ||
      (scores.get(a.character.name) ?? 0) - (scores.get(b.character.name) ?? 0) ||
      (b.sim?.gain ?? 0) - (a.sim?.gain ?? 0) ||
      a.character.name.localeCompare(b.character.name))
    .map((d) => [d.character.name]);
}
```

- [ ] **Step 3: Run tests** → PASS. **Step 4: Commit**
```bash
git add -A && git commit -m "feat(core): suggested starting order"
```

---

### Task 8: Exports (Gargul, TMB checklist, sheet CSV)

**Goal:** Produce the Gargul prio import text, the TMB change checklist (with tick state), and the two sheet CSVs.

**Files:**
- Create: `src/core/export/gargul.ts`, `src/core/export/tmbChecklist.ts`, `src/core/export/sheetCsv.ts`, `tests/core/exports.test.ts`

**Acceptance Criteria:**
- [ ] Gargul: one line per effectively contested item with a non-empty effective order, sorted by item id, `itemID,a,b|c,d`; received and inactive raiders left out; first line matches `^[0-9]+,`
- [ ] Checklist compares effective positions with TMB prios that are not marked received: `add` (in ours only), `move` (both, different position), `remove` (theirs only, or item not contested); each step carries `ticked` from stored ticks
- [ ] Sheet: `items.csv` header `Boss,Item,Highly Contested` with TRUE/FALSE for every item of the configured raid; `priority.csv` rows `Item,<group1>,<group2>...` with ties joined by `|`

**Verify:** `npm run test:core -- exports` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/core/exports.test.ts`:
```ts
import { describe, expect, test } from 'vitest';
import { buildIndex } from '../../src/core/index';
import { entriesFromGroups } from '../../src/core/positions';
import { gargulExport } from '../../src/core/export/gargul';
import { tmbChecklist } from '../../src/core/export/tmbChecklist';
import { itemsCsv, priorityCsv } from '../../src/core/export/sheetCsv';
import { parseCsv } from '../../src/core/parse/csv';
import type { Snapshot } from '../../src/core/types';
import { char, item, snap } from './helpers';

function base(extra: Partial<Snapshot> = {}): Snapshot {
  return snap({
    items: [item(20, 'Seed of Eternity', { boss: 'Bandalar' }), item(10, 'Dreampiercer', { boss: 'Bandalar' }), item(30, 'Quiet Ring', { boss: 'Bandalar' })],
    characters: ['A', 'B', 'C', 'D'].map((n) => char(n)),
    decisions: [
      { itemId: 10, contested: 'yes', note: null, version: 1 },
      { itemId: 20, contested: 'yes', note: null, version: 1 },
      { itemId: 30, contested: 'no', note: null, version: 1 },
    ],
    orders: [...entriesFromGroups(20, [['A'], ['B', 'C'], ['D']]), ...entriesFromGroups(10, [['D'], ['C']]), ...entriesFromGroups(30, [['A']])],
    ...extra,
  });
}

describe('gargul', () => {
  test('lines per contested item, ties with |, received skipped', () => {
    const out = gargulExport(buildIndex(base({ received: [{ character: 'D', itemId: 10, receivedAt: '2026-12-12', awardWeight: 1 }] })));
    expect(out).toBe('10,C\n20,A,B|C,D\n');
    expect(out.split('\n')[0]).toMatch(/^[0-9]+,/);
  });
});

describe('tmb checklist', () => {
  test('add, move, remove, ignoring TMB-received prios', () => {
    const s = base({
      tmbPrios: [
        { itemId: 20, character: 'A', rank: 1, isReceived: false },
        { itemId: 20, character: 'B', rank: 3, isReceived: false },
        { itemId: 20, character: 'Zed', rank: 4, isReceived: false },
        { itemId: 20, character: 'D', rank: 9, isReceived: true },
        { itemId: 30, character: 'A', rank: 1, isReceived: false },
      ],
      ticks: [{ itemId: 20, kind: 'move', character: 'B', targetPosition: 2 }],
    });
    const list = tmbChecklist(buildIndex(s));
    const steps = list.flatMap((g) => g.steps.map((x) => `${g.itemId}:${x.kind}:${x.character}:${x.from ?? '-'}>${x.to ?? '-'}:${x.ticked}`));
    expect(steps).toEqual([
      '10:add:D:->1:false', '10:add:C:->2:false',
      '20:move:B:3>2:true', '20:add:C:->2:false', '20:add:D:->4:false', '20:remove:Zed:4>-:false',
      '30:remove:A:1>-:false',
    ]);
  });
});

describe('sheet csv', () => {
  test('items and priority files', () => {
    const ix = buildIndex(base());
    expect(parseCsv(itemsCsv(ix))).toEqual([
      ['Boss', 'Item', 'Highly Contested'],
      ['Bandalar', 'Dreampiercer', 'TRUE'], ['Bandalar', 'Quiet Ring', 'FALSE'], ['Bandalar', 'Seed of Eternity', 'TRUE'],
    ]);
    expect(parseCsv(priorityCsv(ix))).toEqual([
      ['Item', 'Order'],
      ['Dreampiercer', 'D', 'C'],
      ['Seed of Eternity', 'A', 'B|C', 'D'],
    ]);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/core/export/gargul.ts`:
```ts
import type { Index } from '../index';
import { effectiveOrder } from '../positions';
import { effectiveContested } from '../score';

export function gargulExport(ix: Index): string {
  const lines: string[] = [];
  for (const it of [...ix.snapshot.items].sort((a, b) => a.itemId - b.itemId)) {
    if (!effectiveContested(ix, it)) continue;
    const order = effectiveOrder(ix, it.itemId);
    if (order.length === 0) continue;
    lines.push([String(it.itemId), ...order.map((g) => g.characters.join('|'))].join(','));
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}
```

`src/core/export/tmbChecklist.ts`:
```ts
import type { Index } from '../index';
import { nameKey } from '../names';
import { effectiveOrder } from '../positions';
import { effectiveContested } from '../score';
import type { StepKind } from '../types';

export interface ChecklistStep { kind: StepKind; character: string; from: number | null; to: number | null; ticked: boolean }
export interface ChecklistItem { itemId: number; name: string; steps: ChecklistStep[] }

export function tmbChecklist(ix: Index): ChecklistItem[] {
  const ticked = new Set(ix.snapshot.ticks.map((t) => `${t.itemId}|${t.kind}|${nameKey(t.character)}|${t.targetPosition ?? ''}`));
  const isTicked = (itemId: number, kind: StepKind, character: string, to: number | null) => ticked.has(`${itemId}|${kind}|${nameKey(character)}|${to ?? ''}`);
  const out: ChecklistItem[] = [];

  for (const it of [...ix.snapshot.items].sort((a, b) => a.itemId - b.itemId)) {
    const ours = new Map<string, { name: string; pos: number }>();
    if (effectiveContested(ix, it)) {
      for (const g of effectiveOrder(ix, it.itemId)) for (const n of g.characters) ours.set(nameKey(n), { name: n, pos: g.position });
    }
    const theirs = new Map<string, { name: string; pos: number }>();
    for (const p of ix.tmbPriosOf(it.itemId)) if (!p.isReceived) theirs.set(nameKey(p.character), { name: p.character, pos: p.rank });

    const moves: ChecklistStep[] = [], adds: ChecklistStep[] = [], removes: ChecklistStep[] = [];
    for (const [k, o] of ours) {
      const t = theirs.get(k);
      if (!t) adds.push({ kind: 'add', character: o.name, from: null, to: o.pos, ticked: isTicked(it.itemId, 'add', o.name, o.pos) });
      else if (t.pos !== o.pos) moves.push({ kind: 'move', character: o.name, from: t.pos, to: o.pos, ticked: isTicked(it.itemId, 'move', o.name, o.pos) });
    }
    for (const [k, t] of theirs) {
      if (!ours.has(k)) removes.push({ kind: 'remove', character: t.name, from: t.pos, to: null, ticked: isTicked(it.itemId, 'remove', t.name, null) });
    }
    const byTo = (a: ChecklistStep, b: ChecklistStep) => (a.to ?? 0) - (b.to ?? 0);
    const steps = [...moves.sort(byTo), ...adds.sort(byTo), ...removes.sort((a, b) => (a.from ?? 0) - (b.from ?? 0))];
    if (steps.length) out.push({ itemId: it.itemId, name: it.name, steps });
  }
  return out;
}
```

`src/core/export/sheetCsv.ts`:
```ts
import type { Index } from '../index';
import { toCsv } from '../parse/csv';
import { effectiveOrder } from '../positions';
import { effectiveContested } from '../score';

function raidItems(ix: Index) {
  return ix.snapshot.items
    .filter((i) => i.raid === ix.snapshot.settings.raid)
    .sort((a, b) => a.boss.localeCompare(b.boss) || a.name.localeCompare(b.name));
}

export function itemsCsv(ix: Index): string {
  return toCsv([['Boss', 'Item', 'Highly Contested'], ...raidItems(ix).map((i) => [i.boss, i.name, effectiveContested(ix, i) ? 'TRUE' : 'FALSE'])]);
}

export function priorityCsv(ix: Index): string {
  const rows = [['Item', 'Order']];
  for (const it of raidItems(ix)) {
    if (!effectiveContested(ix, it)) continue;
    const order = effectiveOrder(ix, it.itemId);
    if (order.length) rows.push([it.name, ...order.map((g) => g.characters.join('|'))]);
  }
  return toCsv(rows);
}
```

- [ ] **Step 3: Run tests** → PASS. If the checklist ordering assertion fails only on ordering, fix the implementation's sort, not the test: the order is moves, adds, removes, each by target (or source) position.

- [ ] **Step 4: Commit**
```bash
git add -A && git commit -m "feat(core): Gargul, TMB checklist and sheet CSV exports"
```

---
### Task 9: Import planning (preview + apply data)

**Goal:** Pure functions that take parsed import data plus the current snapshot and return a human-readable summary and the exact rows to write, so the Worker's preview and apply share one code path.

**Files:**
- Create: `src/core/imports.ts`, `tests/core/imports.test.ts`

**Acceptance Criteria:**
- [ ] Loot CSV: new items inserted; existing non-manual items get name/raid/boss/quality updated while slot/armor/ilvl/tokenFor are kept; manual items untouched and counted
- [ ] Characters: new raiders inserted with guessed sim profile; existing raiders keep their sim profile (unless null) and become active; raiders missing from the import become inactive; wishlist and prios replaced; received merged by (character, item, date), only for items in the loot table, new rows frozen at the item's current contention weight; existing rows untouched
- [ ] Sims: sim rows for the imported profiles replace old ones; non-manual items with null slot/armor/ilvl get them filled; token items (matched by name, case-insensitive) get the piece id added to `tokenFor`
- [ ] Every plan has a `summary: string[]` with counts

**Verify:** `npm run test:core -- imports` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/core/imports.test.ts`:
```ts
import { describe, expect, test } from 'vitest';
import { planCharacters, planLootCsv, planSims } from '../../src/core/imports';
import type { ParsedCharacters } from '../../src/core/parse/tmbCharacters';
import type { ParsedSims } from '../../src/core/parse/lyporpSims';
import { char, item, snap } from './helpers';

describe('planLootCsv', () => {
  test('insert, update non-manual, keep manual', () => {
    const current = snap({ items: [item(1, 'Old', { slot: 'Neck', tokenFor: [9] }), item(2, 'Mine', { isManual: true })] });
    const plan = planLootCsv(current, [item(1, 'New Name'), item(2, 'Theirs'), item(3, 'Fresh')]);
    expect(plan.apply.upsertItems.map((i) => [i.itemId, i.name, i.slot, i.tokenFor])).toEqual([[1, 'New Name', 'Neck', [9]], [3, 'Fresh', null, null]]);
    expect(plan.summary).toEqual(['1 new items', '1 items updated', '1 hand-edited items left unchanged']);
  });
});

describe('planCharacters', () => {
  const parsed: ParsedCharacters = {
    characters: [char('Velgah', 'mage-fire'), char('Newbie', 'rogue')],
    wishlist: [{ character: 'Velgah', itemId: 1, rank: 1, isOffspec: false }],
    prios: [{ character: 'Velgah', itemId: 1, rank: 2, isReceived: false }],
    received: [
      { character: 'Velgah', itemId: 1, receivedAt: '2026-12-12' },
      { character: 'Velgah', itemId: 1, receivedAt: '2026-12-05' },
      { character: 'Velgah', itemId: 999, receivedAt: '2026-12-05' },
    ],
    skipped: { alts: 2, otherGroups: 3 }, errors: [],
  };
  const current = snap({
    items: [item(1)],
    characters: [char('Velgah', 'mage-frost'), char('Gone', 'warlock')],
    simResults: [{ simProfile: 'mage-frost', itemId: 1, rating: 'need', gain: 1, metric: 'dps' }],
    received: [{ character: 'velgah', itemId: 1, receivedAt: '2026-12-05', awardWeight: 0.7 }],
  });
  test('roster changes', () => {
    const plan = planCharacters(current, parsed);
    const by = Object.fromEntries(plan.apply.characters.map((c) => [c.name, c]));
    expect(by.Velgah).toMatchObject({ simProfile: 'mage-frost', active: true });
    expect(by.Newbie).toMatchObject({ simProfile: 'rogue', active: true });
    expect(by.Gone).toMatchObject({ active: false });
  });
  test('received merge freezes weight for new rows only', () => {
    const plan = planCharacters(current, parsed);
    // Velgah already received item 1 (Dec 5), so nobody adds demand → contested score 0 → weightFloor 0.1
    expect(plan.apply.newReceived).toEqual([{ character: 'Velgah', itemId: 1, receivedAt: '2026-12-12', awardWeight: 0.1 }]);
    expect(plan.summary).toContain('1 new received items');
    expect(plan.summary).toContain('1 received items from other raids ignored');
    expect(plan.summary).toContain('skipped 2 alts and 3 characters in other raid groups');
  });
});

describe('planSims', () => {
  test('replaces profiles, fills item info, maps tokens', () => {
    const current = snap({ items: [item(500, 'Corrupted Pauldrons of the Harbinger'), item(278933, 'Riptide Pendant'), item(7, 'Hand Made', { isManual: true })] });
    const parsed: ParsedSims = {
      results: [
        { simProfile: 'warrior-fury', itemId: 280903, rating: 'need', gain: 19.6, metric: 'dps' },
        { simProfile: 'warrior-fury', itemId: 278933, rating: 'if_free', gain: 4.8, metric: 'dps' },
      ],
      itemInfo: [
        { itemId: 280903, name: 'Shoulders of Glory', slot: 'Shoulder', armorType: 'plate', ilvl: 70, token: 'corrupted pauldrons of the harbinger', boss: 'Kathris the Haunted', raid: 'Hyjal Summit' },
        { itemId: 278933, name: 'Riptide Pendant', slot: 'Neck', armorType: null, ilvl: 68, token: null, boss: 'Well of Sorrow', raid: 'Barrow Deeps' },
        { itemId: 7, name: 'Hand Made', slot: 'Back', armorType: 'cloth', ilvl: 70, token: null, boss: 'X', raid: 'Hyjal Summit' },
      ],
      errors: [],
    };
    const plan = planSims(current, parsed);
    expect(plan.apply.profiles).toEqual(['warrior-fury']);
    expect(plan.apply.simResults.length).toBe(2);
    const by = Object.fromEntries(plan.apply.itemUpdates.map((i) => [i.itemId, i]));
    expect(by[500]!.tokenFor).toEqual([280903]);
    expect(by[278933]).toMatchObject({ slot: 'Neck', ilvl: 68 });
    expect(by[7]).toBeUndefined();
    expect(plan.summary).toEqual(['2 sim results for 1 specs', '1 items got slot details', '1 tier tokens mapped']);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/core/imports.ts`:
```ts
import { contentionWeight } from './fairness';
import { buildIndex } from './index';
import { nameKey } from './names';
import type { ParsedCharacters } from './parse/tmbCharacters';
import type { ParsedSims } from './parse/lyporpSims';
import type { Character, Item, Received, SimResult, Snapshot, TmbPrio, WishlistEntry } from './types';

export interface Plan<T> { summary: string[]; errors: string[]; apply: T }

export function planLootCsv(current: Snapshot, parsed: Item[], errors: string[] = []): Plan<{ upsertItems: Item[] }> {
  const existing = new Map(current.items.map((i) => [i.itemId, i]));
  const upsertItems: Item[] = [];
  let added = 0, updated = 0, manual = 0;
  for (const p of parsed) {
    const e = existing.get(p.itemId);
    if (!e) { upsertItems.push(p); added++; continue; }
    if (e.isManual) { manual++; continue; }
    if (e.name !== p.name || e.raid !== p.raid || e.boss !== p.boss || e.quality !== p.quality) {
      upsertItems.push({ ...e, name: p.name, raid: p.raid, boss: p.boss, quality: p.quality });
      updated++;
    }
  }
  return { summary: [`${added} new items`, `${updated} items updated`, `${manual} hand-edited items left unchanged`], errors, apply: { upsertItems } };
}

export function planCharacters(current: Snapshot, parsed: ParsedCharacters): Plan<{
  characters: Character[]; wishlist: WishlistEntry[]; prios: TmbPrio[]; newReceived: Received[];
}> {
  const ix = buildIndex(current);
  const incoming = new Map(parsed.characters.map((c) => [nameKey(c.name), c]));
  const characters: Character[] = [];
  let added = 0, deactivated = 0;
  for (const c of parsed.characters) {
    const e = ix.char(c.name);
    if (!e) { characters.push(c); added++; continue; }
    characters.push({ ...e, class: c.class, tmbSpec: c.tmbSpec, simProfile: e.simProfile ?? c.simProfile, active: true });
  }
  for (const e of current.characters) {
    if (!incoming.has(nameKey(e.name)) && e.active) { characters.push({ ...e, active: false }); deactivated++; }
  }

  const have = new Set(current.received.map((r) => `${nameKey(r.character)}|${r.itemId}|${r.receivedAt}`));
  const newReceived: Received[] = [];
  let otherRaids = 0;
  for (const r of parsed.received) {
    const it = ix.item(r.itemId);
    if (!it) { otherRaids++; continue; }
    const key = `${nameKey(r.character)}|${r.itemId}|${r.receivedAt}`;
    if (have.has(key)) continue;
    have.add(key);
    newReceived.push({ ...r, awardWeight: contentionWeight(ix, it) });
  }

  return {
    summary: [
      `${added} new characters`, `${deactivated} characters set inactive`,
      `${parsed.wishlist.length} wishlist entries (was ${current.wishlist.length})`,
      `${parsed.prios.length} TMB prios`, `${newReceived.length} new received items`,
      `${otherRaids} received items from other raids ignored`,
      `skipped ${parsed.skipped.alts} alts and ${parsed.skipped.otherGroups} characters in other raid groups`,
    ],
    errors: parsed.errors,
    apply: { characters, wishlist: parsed.wishlist, prios: parsed.prios, newReceived },
  };
}

export function planSims(current: Snapshot, parsed: ParsedSims): Plan<{ profiles: string[]; simResults: SimResult[]; itemUpdates: Item[] }> {
  const profiles = [...new Set(parsed.results.map((r) => r.simProfile))].sort();
  const byId = new Map(current.items.map((i) => [i.itemId, { ...i }]));
  const byName = new Map(current.items.map((i) => [i.name.toLowerCase(), i.itemId]));
  const changed = new Set<number>();
  let filled = 0;
  let tokens = 0;
  for (const info of parsed.itemInfo) {
    const it = byId.get(info.itemId);
    if (it && !it.isManual && (it.slot === null || it.armorType === null || it.ilvl === null)) {
      const before = JSON.stringify([it.slot, it.armorType, it.ilvl]);
      it.slot ??= info.slot; it.armorType ??= info.armorType; it.ilvl ??= info.ilvl;
      if (JSON.stringify([it.slot, it.armorType, it.ilvl]) !== before) { changed.add(it.itemId); filled++; }
    }
    if (info.token) {
      const tokenId = byName.get(info.token.toLowerCase());
      const tok = tokenId !== undefined ? byId.get(tokenId) : undefined;
      if (tok && !tok.isManual && !(tok.tokenFor ?? []).includes(info.itemId)) {
        tok.tokenFor = [...(tok.tokenFor ?? []), info.itemId];
        changed.add(tok.itemId);
        tokens++;
      }
    }
  }
  return {
    summary: [`${parsed.results.length} sim results for ${profiles.length} specs`, `${filled} items got slot details`, `${tokens} tier tokens mapped`],
    errors: parsed.errors,
    apply: { profiles, simResults: parsed.results, itemUpdates: [...changed].map((id) => byId.get(id)!) },
  };
}
```

- [ ] **Step 3: Run tests** → PASS. **Step 4: Commit**
```bash
git add -A && git commit -m "feat(core): import planning for loot table, characters and sims"
```

---
### Task 10: D1 schema and data access

**Goal:** The D1 schema and a `db.ts` module that loads a full `Snapshot` and builds the write statements every route uses, including chunked inserts and audit rows.

**Files:**
- Create: `migrations/0001_init.sql`, `src/worker/env.ts`, `src/worker/db.ts`, `tests/worker/apply-migrations.ts`, `tests/worker/env.d.ts`, `tests/worker/db.test.ts`

**Acceptance Criteria:**
- [ ] `loadSnapshot` on an empty database returns empty lists, `DEFAULT_SETTINGS` and `settingsVersion` 0
- [ ] Rows written with the helpers load back as the same core types (booleans, JSON `tokenFor`, null `targetPosition` stored as 0 and read back as null)
- [ ] `chunkedInsert` never binds more than 100 parameters per statement
- [ ] `bumpDecisionVersion` returns false when the expected version is stale

**Verify:** `npm run test:worker -- db` → all pass

**Steps:**

- [ ] **Step 1: Schema**

`migrations/0001_init.sql`:
```sql
CREATE TABLE items (
  item_id INTEGER PRIMARY KEY, name TEXT NOT NULL, raid TEXT NOT NULL, boss TEXT NOT NULL,
  slot TEXT, armor_type TEXT, ilvl INTEGER, quality TEXT, token_for TEXT,
  is_manual INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE TABLE characters (
  name TEXT PRIMARY KEY COLLATE NOCASE, class TEXT NOT NULL, tmb_spec TEXT, sim_profile TEXT,
  active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
);
CREATE TABLE sim_results (
  sim_profile TEXT NOT NULL, item_id INTEGER NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('need','if_free','pass')), gain REAL NOT NULL,
  metric TEXT NOT NULL CHECK (metric IN ('dps','tps')),
  PRIMARY KEY (sim_profile, item_id)
);
CREATE TABLE wishlist_entries (character TEXT NOT NULL COLLATE NOCASE, item_id INTEGER NOT NULL, rank INTEGER NOT NULL, is_offspec INTEGER NOT NULL);
CREATE TABLE received (
  character TEXT NOT NULL COLLATE NOCASE, item_id INTEGER NOT NULL, received_at TEXT NOT NULL, award_weight REAL NOT NULL,
  PRIMARY KEY (character, item_id, received_at)
);
CREATE TABLE tmb_prios_snapshot (item_id INTEGER NOT NULL, character TEXT NOT NULL COLLATE NOCASE, rank INTEGER NOT NULL, is_received INTEGER NOT NULL);
CREATE TABLE decisions (
  item_id INTEGER PRIMARY KEY, contested TEXT NOT NULL DEFAULT 'auto' CHECK (contested IN ('yes','no','auto')),
  note TEXT, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE loot_order (item_id INTEGER NOT NULL, position INTEGER NOT NULL, character TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (item_id, character));
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
INSERT INTO settings (id, json, version) VALUES (1, '{}', 0);
CREATE TABLE checklist_ticks (
  item_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('add','move','remove')), character TEXT NOT NULL COLLATE NOCASE,
  target_position INTEGER NOT NULL DEFAULT 0, ticked_by TEXT NOT NULL, ticked_at TEXT NOT NULL,
  PRIMARY KEY (item_id, kind, character, target_position)
);
CREATE TABLE imports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, filename TEXT, uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL, summary TEXT NOT NULL);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, before TEXT, after TEXT);
```

- [ ] **Step 2: Env type and test setup**

`src/worker/env.ts`:
```ts
export type AuthMode = 'lyporp' | 'access' | 'passphrase';
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BASE_PATH: string;
  AUTH_MODE: AuthMode;
  LYPORP_ME_URL: string;
  LYPORP_SIMS_URL?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  OFFICER_PASSPHRASE?: string;
  SESSION_SECRET?: string;
}
```

`tests/worker/env.d.ts`:
```ts
import type { Env } from '../../src/worker/env';
declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env { TEST_MIGRATIONS: D1Migration[] }
}
```

`tests/worker/apply-migrations.ts`:
```ts
import { applyD1Migrations, env } from 'cloudflare:test';
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
```
(Each test file gets isolated storage, so every file starts from the migrated, empty schema.)

- [ ] **Step 3: Failing test**

`tests/worker/db.test.ts`:
```ts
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
```
Run: `npm run test:worker -- db` → FAIL.

- [ ] **Step 4: Implement**

`src/worker/db.ts`:
```ts
import { mergeSettings } from '../core/settings';
import type { Character, ChecklistTick, Contested, Item, OrderEntry, Received, Snapshot, TmbPrio, WishlistEntry } from '../core/types';

const MAX_PARAMS = 100;

export function chunkedInsert(db: D1Database, table: string, columns: string[], rows: unknown[][], verb = 'INSERT'): D1PreparedStatement[] {
  const perRow = columns.length;
  const rowsPerStmt = Math.max(1, Math.floor(MAX_PARAMS / perRow));
  const out: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += rowsPerStmt) {
    const chunk = rows.slice(i, i + rowsPerStmt);
    const values = chunk.map(() => `(${columns.map(() => '?').join(',')})`).join(',');
    out.push(db.prepare(`${verb} INTO ${table} (${columns.join(',')}) VALUES ${values}`).bind(...chunk.flat()));
  }
  return out;
}

export async function loadSnapshot(db: D1Database): Promise<Snapshot> {
  const [items, chars, sims, wl, rec, dec, ord, prios, ticks, settings] = await db.batch([
    db.prepare('SELECT * FROM items'),
    db.prepare('SELECT * FROM characters ORDER BY name'),
    db.prepare('SELECT * FROM sim_results'),
    db.prepare('SELECT * FROM wishlist_entries'),
    db.prepare('SELECT * FROM received'),
    db.prepare('SELECT * FROM decisions'),
    db.prepare('SELECT * FROM loot_order ORDER BY item_id, position'),
    db.prepare('SELECT * FROM tmb_prios_snapshot'),
    db.prepare('SELECT * FROM checklist_ticks'),
    db.prepare('SELECT json, version FROM settings WHERE id = 1'),
  ]);
  const rows = (r: D1Result | undefined) => (r?.results ?? []) as any[];
  const st = rows(settings)[0] ?? { json: '{}', version: 0 };
  return {
    items: rows(items).map((r): Item => ({
      itemId: r.item_id, name: r.name, raid: r.raid, boss: r.boss, slot: r.slot, armorType: r.armor_type, ilvl: r.ilvl,
      quality: r.quality, tokenFor: r.token_for ? JSON.parse(r.token_for) : null, isManual: !!r.is_manual,
    })),
    characters: rows(chars).map((r): Character => ({ name: r.name, class: r.class, tmbSpec: r.tmb_spec, simProfile: r.sim_profile, active: !!r.active })),
    simResults: rows(sims).map((r) => ({ simProfile: r.sim_profile, itemId: r.item_id, rating: r.rating, gain: r.gain, metric: r.metric })),
    wishlist: rows(wl).map((r): WishlistEntry => ({ character: r.character, itemId: r.item_id, rank: r.rank, isOffspec: !!r.is_offspec })),
    received: rows(rec).map((r): Received => ({ character: r.character, itemId: r.item_id, receivedAt: r.received_at, awardWeight: r.award_weight })),
    decisions: rows(dec).map((r) => ({ itemId: r.item_id, contested: r.contested as Contested, note: r.note, version: r.version })),
    orders: rows(ord).map((r): OrderEntry => ({ itemId: r.item_id, position: r.position, character: r.character })),
    tmbPrios: rows(prios).map((r): TmbPrio => ({ itemId: r.item_id, character: r.character, rank: r.rank, isReceived: !!r.is_received })),
    ticks: rows(ticks).map((r): ChecklistTick => ({ itemId: r.item_id, kind: r.kind, character: r.character, targetPosition: r.target_position === 0 ? null : r.target_position })),
    settings: mergeSettings(JSON.parse(st.json)),
    settingsVersion: st.version,
  };
}

export function upsertItemStmt(db: D1Database, i: Item, now: string) {
  return db.prepare(`INSERT INTO items (item_id,name,raid,boss,slot,armor_type,ilvl,quality,token_for,is_manual,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(item_id) DO UPDATE SET name=excluded.name, raid=excluded.raid, boss=excluded.boss, slot=excluded.slot,
      armor_type=excluded.armor_type, ilvl=excluded.ilvl, quality=excluded.quality, token_for=excluded.token_for,
      is_manual=excluded.is_manual, updated_at=excluded.updated_at`)
    .bind(i.itemId, i.name, i.raid, i.boss, i.slot, i.armorType, i.ilvl, i.quality, i.tokenFor ? JSON.stringify(i.tokenFor) : null, i.isManual ? 1 : 0, now);
}

export function upsertCharacterStmt(db: D1Database, c: Character, now: string) {
  return db.prepare(`INSERT INTO characters (name,class,tmb_spec,sim_profile,active,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(name) DO UPDATE SET class=excluded.class, tmb_spec=excluded.tmb_spec, sim_profile=excluded.sim_profile,
      active=excluded.active, updated_at=excluded.updated_at`)
    .bind(c.name, c.class, c.tmbSpec, c.simProfile, c.active ? 1 : 0, now);
}

export function replaceWishlistStmts(db: D1Database, rows: WishlistEntry[]) {
  return [db.prepare('DELETE FROM wishlist_entries'),
    ...chunkedInsert(db, 'wishlist_entries', ['character', 'item_id', 'rank', 'is_offspec'], rows.map((w) => [w.character, w.itemId, w.rank, w.isOffspec ? 1 : 0]))];
}

export function replacePriosStmts(db: D1Database, rows: TmbPrio[]) {
  return [db.prepare('DELETE FROM tmb_prios_snapshot'),
    ...chunkedInsert(db, 'tmb_prios_snapshot', ['item_id', 'character', 'rank', 'is_received'], rows.map((p) => [p.itemId, p.character, p.rank, p.isReceived ? 1 : 0]))];
}

export function insertReceivedStmts(db: D1Database, rows: Received[]) {
  return chunkedInsert(db, 'received', ['character', 'item_id', 'received_at', 'award_weight'], rows.map((r) => [r.character, r.itemId, r.receivedAt, r.awardWeight]), 'INSERT OR IGNORE');
}

export function replaceSimProfileStmts(db: D1Database, profiles: string[], rows: { simProfile: string; itemId: number; rating: string; gain: number; metric: string }[]) {
  return [
    ...profiles.map((p) => db.prepare('DELETE FROM sim_results WHERE sim_profile = ?').bind(p)),
    ...chunkedInsert(db, 'sim_results', ['sim_profile', 'item_id', 'rating', 'gain', 'metric'], rows.map((r) => [r.simProfile, r.itemId, r.rating, r.gain, r.metric]), 'INSERT OR REPLACE'),
  ];
}

export function ensureDecisionStmt(db: D1Database, itemId: number) {
  return db.prepare('INSERT OR IGNORE INTO decisions (item_id) VALUES (?)').bind(itemId);
}

/** Atomically claims the next version. False means another officer saved first. */
export async function bumpDecisionVersion(db: D1Database, itemId: number, expected: number): Promise<boolean> {
  const r = await db.prepare('UPDATE decisions SET version = version + 1 WHERE item_id = ? AND version = ?').bind(itemId, expected).run();
  return (r.meta.changes ?? 0) === 1;
}

export function setDecisionStmt(db: D1Database, itemId: number, contested: Contested, note: string | null) {
  return db.prepare('UPDATE decisions SET contested = ?, note = ? WHERE item_id = ?').bind(contested, note, itemId);
}

export function replaceOrderStmts(db: D1Database, itemId: number, entries: OrderEntry[]) {
  return [db.prepare('DELETE FROM loot_order WHERE item_id = ?').bind(itemId),
    ...chunkedInsert(db, 'loot_order', ['item_id', 'position', 'character'], entries.map((e) => [e.itemId, e.position, e.character]))];
}

export function tickStmt(db: D1Database, t: ChecklistTick, who: string, now: string) {
  return db.prepare('INSERT OR REPLACE INTO checklist_ticks (item_id,kind,character,target_position,ticked_by,ticked_at) VALUES (?,?,?,?,?,?)')
    .bind(t.itemId, t.kind, t.character, t.targetPosition ?? 0, who, now);
}

export function untickStmt(db: D1Database, t: ChecklistTick) {
  return db.prepare('DELETE FROM checklist_ticks WHERE item_id=? AND kind=? AND character=? AND target_position=?')
    .bind(t.itemId, t.kind, t.character, t.targetPosition ?? 0);
}

export function auditStmt(db: D1Database, who: string, action: string, target: string, before: unknown, after: unknown, now: string) {
  return db.prepare('INSERT INTO audit_log (at,who,action,target,before,after) VALUES (?,?,?,?,?,?)')
    .bind(now, who, action, target, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after));
}

export function importStmt(db: D1Database, kind: string, filename: string | null, who: string, summary: string[], now: string) {
  return db.prepare('INSERT INTO imports (kind,filename,uploaded_by,uploaded_at,summary) VALUES (?,?,?,?,?)')
    .bind(kind, filename, who, now, JSON.stringify(summary));
}
```

- [ ] **Step 5: Run tests** → `npm run test:worker -- db` PASS. If `chunkedInsert` makes 13 statements instead of the test's expectation, the test is right: 5 columns → 20 rows per statement → 13 statements for 250 rows (`Math.ceil(250/20)`).

- [ ] **Step 6: Commit**
```bash
git add -A && git commit -m "feat(worker): D1 schema and data access helpers"
```

---

### Task 11: Officer authentication and write guard

**Goal:** Resolve whether a request comes from an officer (Lyporp sign-in, Cloudflare Access, or passphrase session) and reject unsafe writes.

**Files:**
- Create: `src/worker/auth.ts`, `tests/worker/auth.test.ts`

**Acceptance Criteria:**
- [ ] Lyporp mode: forwards the request's `Cookie` to `LYPORP_ME_URL`; `{user:{officer:true, display}}` → officer named by `display`; `user` null or `officer` false → not officer; non-2xx, bad JSON, network error or >3s → not officer with `authError: 'Sign-in check failed'`; no cookie → not officer without calling out
- [ ] Access mode: no `Cf-Access-Jwt-Assertion` → not officer; a valid JWT for `ACCESS_AUD` → officer named by its `email`
- [ ] Passphrase mode: `signSession`/`verifySession` round-trip; tampered or expired cookies are rejected
- [ ] `checkWrite` returns 403 for a missing/foreign `Origin` or non-JSON body, 503 when `authError` is set, 401 when not an officer, and null when allowed

**Verify:** `npm run test:worker -- auth` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/worker/auth.test.ts`:
```ts
import { describe, expect, test, vi } from 'vitest';
import { checkWrite, resolveViewer, signSession, verifySession } from '../../src/worker/auth';
import type { Env } from '../../src/worker/env';

const base: Env = {
  DB: undefined as any, ASSETS: undefined as any, BASE_PATH: '/cringe/loot-council', AUTH_MODE: 'lyporp',
  LYPORP_ME_URL: 'https://lyporp.com/cringe/api/me', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', SESSION_SECRET: 's3cret', OFFICER_PASSPHRASE: 'pw',
};
const req = (headers: Record<string, string> = {}, method = 'GET') => new Request('https://lyporp.com/cringe/loot-council/api/state', { method, headers });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('lyporp mode', () => {
  test('officer', async () => {
    const f = vi.fn(async () => json({ user: { display: 'Velgah', officer: true }, login_ready: true }));
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f)).toEqual({ officer: true, who: 'Velgah' });
    expect(f).toHaveBeenCalledWith('https://lyporp.com/cringe/api/me', expect.objectContaining({ headers: expect.objectContaining({ Cookie: 'sid=1' }) }));
  });
  test('signed-in non-officer and anonymous', async () => {
    expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, async () => json({ user: { display: 'X', officer: false } }))).toEqual({ officer: false, who: null });
    const f = vi.fn();
    expect(await resolveViewer(req(), base, f as any)).toEqual({ officer: false, who: null });
    expect(f).not.toHaveBeenCalled();
  });
  test('failures fail closed with authError', async () => {
    for (const f of [async () => json({ error: 'down' }, 502), async () => new Response('<html>'), async () => { throw new Error('net'); }]) {
      expect(await resolveViewer(req({ Cookie: 'sid=1' }), base, f as any)).toEqual({ officer: false, who: null, authError: 'Sign-in check failed' });
    }
  });
});

describe('access mode', () => {
  test('missing assertion is not an officer', async () => {
    expect(await resolveViewer(req(), { ...base, AUTH_MODE: 'access', ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com', ACCESS_AUD: 'aud' })).toEqual({ officer: false, who: null });
  });
});

describe('passphrase sessions', () => {
  test('round trip, tamper and expiry', async () => {
    const now = 1_800_000_000_000;
    const cookie = await signSession('Velgah', 's3cret', now);
    expect(await verifySession(cookie, 's3cret', now + 1000)).toBe('Velgah');
    expect(await verifySession(cookie.replace('Velgah', 'Mallory'), 's3cret', now)).toBeNull();
    expect(await verifySession(cookie, 'other', now)).toBeNull();
    expect(await verifySession(cookie, 's3cret', now + 31 * 86400_000)).toBeNull();
    const env = { ...base, AUTH_MODE: 'passphrase' as const };
    expect(await resolveViewer(req({ Cookie: `lc_session=${encodeURIComponent(cookie)}` }), env, undefined, now)).toEqual({ officer: true, who: 'Velgah' });
  });
});

describe('checkWrite', () => {
  const officer = { officer: true as const, who: 'V' };
  const w = (h: Record<string, string>) => req(h, 'PUT');
  test('origin and content type', () => {
    expect(checkWrite(w({ 'Content-Type': 'application/json' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'application/json', Origin: 'https://evil.example' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'text/plain', Origin: 'https://lyporp.com' }), officer)?.status).toBe(403);
    expect(checkWrite(w({ 'Content-Type': 'application/json; charset=utf-8', Origin: 'https://lyporp.com' }), officer)).toBeNull();
  });
  test('auth states', () => {
    const h = { 'Content-Type': 'application/json', Origin: 'https://lyporp.com' };
    expect(checkWrite(w(h), { officer: false, who: null })?.status).toBe(401);
    expect(checkWrite(w(h), { officer: false, who: null, authError: 'Sign-in check failed' })?.status).toBe(503);
  });
  test('GET is always allowed', () => { expect(checkWrite(req(), { officer: false, who: null })).toBeNull(); });
});
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/worker/auth.ts`:
```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Env } from './env';

export type Viewer = { officer: true; who: string } | { officer: false; who: null; authError?: string };
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const NOT_OFFICER: Viewer = { officer: false, who: null };
const FAILED: Viewer = { officer: false, who: null, authError: 'Sign-in check failed' };
const SESSION_DAYS = 30;

function cookieValue(req: Request, name: string): string | null {
  const raw = req.headers.get('Cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=+$/, '');
}

export async function signSession(who: string, secret: string, now = Date.now()): Promise<string> {
  const payload = `${encodeURIComponent(who)}.${now + SESSION_DAYS * 86400_000}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifySession(cookie: string, secret: string, now = Date.now()): Promise<string | null> {
  const parts = cookie.split('.');
  if (parts.length !== 3) return null;
  const [who, exp, sig] = parts as [string, string, string];
  if ((await hmac(secret, `${who}.${exp}`)) !== sig) return null;
  if (Number(exp) < now) return null;
  return decodeURIComponent(who);
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export async function resolveViewer(req: Request, env: Env, fetcher: Fetcher = fetch, now = Date.now()): Promise<Viewer> {
  if (env.AUTH_MODE === 'lyporp') {
    const cookie = req.headers.get('Cookie');
    if (!cookie) return NOT_OFFICER;
    try {
      const r = await fetcher(env.LYPORP_ME_URL, { headers: { Cookie: cookie, Accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
      if (!r.ok) return FAILED;
      const data = (await r.json()) as { user?: { officer?: boolean; display?: string } | null };
      return data.user?.officer === true ? { officer: true, who: data.user.display || 'officer' } : NOT_OFFICER;
    } catch {
      return FAILED;
    }
  }
  if (env.AUTH_MODE === 'access') {
    const token = req.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) return NOT_OFFICER;
    try {
      jwks ??= createRemoteJWKSet(new URL(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`));
      const { payload } = await jwtVerify(token, jwks, { issuer: `https://${env.ACCESS_TEAM_DOMAIN}`, audience: env.ACCESS_AUD });
      return typeof payload.email === 'string' ? { officer: true, who: payload.email } : NOT_OFFICER;
    } catch {
      return FAILED;
    }
  }
  const cookie = cookieValue(req, 'lc_session');
  if (!cookie || !env.SESSION_SECRET) return NOT_OFFICER;
  const who = await verifySession(cookie, env.SESSION_SECRET, now);
  return who ? { officer: true, who } : NOT_OFFICER;
}

export function sessionCookie(value: string, basePath: string, maxAgeSeconds = SESSION_DAYS * 86400): string {
  return `lc_session=${encodeURIComponent(value)}; Path=${basePath || '/'}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

const deny = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });

/** Returns a Response to send if the write must be refused, else null. */
export function checkWrite(req: Request, viewer: Viewer): Response | null {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const origin = req.headers.get('Origin');
  if (!origin || origin !== new URL(req.url).origin) return deny(403, 'Cross-site request refused');
  if (!(req.headers.get('Content-Type') ?? '').startsWith('application/json')) return deny(403, 'Expected a JSON request');
  if (!viewer.officer) return viewer.authError ? deny(503, viewer.authError) : deny(401, 'Officers only');
  return null;
}
```

- [ ] **Step 3: Run tests** → PASS. **Step 4: Commit**
```bash
git add -A && git commit -m "feat(worker): officer auth (Lyporp, Access, passphrase) and write guard"
```

---
### Task 12: Worker app, state and edit routes

**Goal:** The Hono app behind `BASE_PATH`: static assets, `/api/me`, `/api/state`, passphrase login/logout, and the officer edit routes (items, decisions, loot orders, characters, settings, checklist ticks), each audited.

**Files:**
- Create: `src/worker/index.ts`, `src/worker/app.ts`, `src/worker/routes/state.ts`, `src/worker/routes/edits.ts`, `tests/worker/helpers.ts`, `tests/worker/api.test.ts`

**Acceptance Criteria:**
- [ ] Requests outside `BASE_PATH` get 404; `BASE_PATH` without a trailing slash redirects to `BASE_PATH/`; other non-API paths are served from `ASSETS` with the base stripped
- [ ] `GET /api/me` returns the viewer plus `authMode` and `loginUrl` (Lyporp's `/auth/login` in lyporp mode, else null)
- [ ] `GET /api/state` strips `note` from decisions unless the viewer is an officer
- [ ] `PUT /api/orders/:id` with the current version saves, bumps the version, and turns an `auto` decision into `yes`; a stale version returns 409 with the latest decision and groups
- [ ] `PUT /api/decisions/:id`, `/api/settings` use the same version check; `PUT /api/characters/:name` only accepts a known sim profile or null
- [ ] Every successful write adds an `audit_log` row naming the officer
- [ ] Writes without login → 401; without `Origin` → 403

**Verify:** `npm run test:worker -- api` → all pass

**Steps:**

- [ ] **Step 1: Test helpers**

`tests/worker/helpers.ts`:
```ts
import { SELF } from 'cloudflare:test';

export const ORIGIN = 'https://example.com';
export const BASE = `${ORIGIN}/cringe/loot-council`;

export async function login(): Promise<string> {
  const r = await SELF.fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ passphrase: 'test-pass', name: 'Tester' }),
  });
  if (r.status !== 200) throw new Error(`login failed: ${r.status}`);
  return r.headers.get('Set-Cookie')!.split(';')[0]!;
}

export function put(path: string, body: unknown, cookie?: string, method = 'PUT') {
  return SELF.fetch(`${BASE}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

export async function state(cookie?: string) {
  const r = await SELF.fetch(`${BASE}/api/state`, { headers: cookie ? { Cookie: cookie } : {} });
  return (await r.json()) as any;
}
```

- [ ] **Step 2: Failing tests**

`tests/worker/api.test.ts`:
```ts
import { env, SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, test } from 'vitest';
import { BASE, ORIGIN, login, put, state } from './helpers';

let cookie = '';
beforeAll(async () => {
  cookie = await login();
  await env.DB.prepare(`INSERT INTO items (item_id,name,raid,boss,updated_at) VALUES (1,'Dreampiercer','Hyjal Summit','Bandalar','x')`).run();
  await env.DB.prepare(`INSERT INTO characters (name,class,updated_at) VALUES ('A','warrior','x'),('B','hunter','x')`).run();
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
});

describe('orders and decisions', () => {
  test('save, version bump, auto→yes, conflict', async () => {
    const ok = await put('/api/orders/1', { groups: [['A'], ['B']], version: 0 }, cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ version: 1 });
    const s = await state(cookie);
    expect(s.decisions).toEqual([{ itemId: 1, contested: 'yes', note: null, version: 1 }]);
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
    const r = await put('/api/decisions/1', { contested: 'yes', note: 'hunters first', version: 1 }, cookie);
    expect(r.status).toBe(200);
    expect((await state(cookie)).decisions[0].note).toBe('hunters first');
    expect((await state()).decisions[0].note).toBeNull();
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
  });
  test('manual item edit and ticks', async () => {
    expect((await put('/api/items/2', { name: 'New Drop', raid: 'Hyjal Summit', boss: 'Bandalar', slot: 'Neck' }, cookie)).status).toBe(200);
    expect((await state()).items.find((i: any) => i.itemId === 2)).toMatchObject({ name: 'New Drop', isManual: true, slot: 'Neck' });
    expect((await put('/api/ticks', { itemId: 1, kind: 'add', character: 'A', targetPosition: 1, ticked: true }, cookie)).status).toBe(200);
    expect((await state()).ticks).toEqual([{ itemId: 1, kind: 'add', character: 'A', targetPosition: 1 }]);
  });
});
```
Run: `npm run test:worker -- api` → FAIL.

- [ ] **Step 3: Implement the app**

`src/worker/app.ts` (shared Hono type and JSON helpers):
```ts
import { Hono } from 'hono';
import type { Viewer } from './auth';
import type { Env } from './env';

export type AppEnv = { Bindings: Env; Variables: { viewer: Viewer; now: string } };
export const newApp = () => new Hono<AppEnv>();
export const officerName = (v: Viewer) => (v.officer ? v.who : 'anonymous');
export class BadRequest extends Error {}
```

`src/worker/routes/state.ts`:
```ts
import { loadSnapshot } from '../db';
import { checkWrite, sessionCookie, signSession } from '../auth';
import { newApp } from '../app';

export const stateRoutes = newApp();

stateRoutes.get('/me', (c) => c.json({
  ...c.get('viewer'),
  authMode: c.env.AUTH_MODE,
  // Lyporp's sign-in lives next to /me: /cringe/api/auth/login?next=<path>
  loginUrl: c.env.AUTH_MODE === 'lyporp' ? c.env.LYPORP_ME_URL.replace(/\/me$/, '/auth/login') : null,
}));

stateRoutes.get('/state', async (c) => {
  const s = await loadSnapshot(c.env.DB);
  if (!c.get('viewer').officer) s.decisions = s.decisions.map((d) => ({ ...d, note: null }));
  return c.json(s);
});

stateRoutes.post('/login', async (c) => {
  // Origin/JSON checks apply; officer check does not (this is how you become one).
  const guard = checkWrite(c.req.raw, { officer: true, who: 'login' });
  if (guard) return guard;
  if (c.env.AUTH_MODE !== 'passphrase' || !c.env.OFFICER_PASSPHRASE || !c.env.SESSION_SECRET) return c.json({ error: 'Passphrase login is off' }, 404);
  const body = await c.req.json<{ passphrase?: string; name?: string }>().catch(() => ({} as { passphrase?: string; name?: string }));
  const name = (body.name ?? '').trim().slice(0, 40);
  if (body.passphrase !== c.env.OFFICER_PASSPHRASE || !name) return c.json({ error: 'Wrong passphrase' }, 401);
  c.header('Set-Cookie', sessionCookie(await signSession(name, c.env.SESSION_SECRET), c.env.BASE_PATH));
  return c.json({ officer: true, who: name });
});

stateRoutes.post('/logout', (c) => {
  c.header('Set-Cookie', sessionCookie('', c.env.BASE_PATH, 0));
  return c.json({ ok: true });
});
```

`src/worker/routes/edits.ts`:
```ts
import { nameKey } from '../../core/names';
import { entriesFromGroups, groupsFromEntries } from '../../core/positions';
import { mergeSettings } from '../../core/settings';
import { SIM_PROFILES } from '../../core/specMap';
import type { Contested, Item, OrderGroups, StepKind } from '../../core/types';
import { BadRequest, newApp, officerName } from '../app';
import {
  auditStmt, bumpDecisionVersion, ensureDecisionStmt, loadSnapshot, replaceOrderStmts, setDecisionStmt, tickStmt,
  untickStmt, upsertCharacterStmt, upsertItemStmt,
} from '../db';

export const editRoutes = newApp();

const CONTESTED: Contested[] = ['yes', 'no', 'auto'];
const KINDS: StepKind[] = ['add', 'move', 'remove'];

async function conflict(db: D1Database, itemId: number) {
  const s = await loadSnapshot(db);
  return {
    error: 'conflict',
    decision: s.decisions.find((d) => d.itemId === itemId) ?? null,
    groups: groupsFromEntries(s.orders.filter((o) => o.itemId === itemId)),
  };
}

editRoutes.put('/orders/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await c.req.json<{ groups: OrderGroups; version: number }>();
  const s = await loadSnapshot(c.env.DB);
  const known = new Map(s.characters.map((ch) => [nameKey(ch.name), ch.name]));
  if (!s.items.some((i) => i.itemId === itemId)) throw new BadRequest('Unknown item');
  if (!Array.isArray(body.groups) || !Number.isInteger(body.version)) throw new BadRequest('Expected { groups, version }');
  const seen = new Set<string>();
  const groups = body.groups.map((g) => g.map((n) => {
    const k = nameKey(String(n));
    if (!known.has(k)) throw new BadRequest(`Unknown raider: ${n}`);
    if (seen.has(k)) throw new BadRequest(`${n} is listed twice`);
    seen.add(k);
    return known.get(k)!;
  })).filter((g) => g.length > 0);

  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId), 409);
  const before = groupsFromEntries(s.orders.filter((o) => o.itemId === itemId));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE decisions SET contested = 'yes' WHERE item_id = ? AND contested = 'auto'`).bind(itemId),
    ...replaceOrderStmts(c.env.DB, itemId, entriesFromGroups(itemId, groups)),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'order.save', `item:${itemId}`, before, groups, c.get('now')),
  ]);
  return c.json({ version: body.version + 1 });
});

editRoutes.put('/decisions/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await c.req.json<{ contested: Contested; note: string | null; version: number }>();
  if (!CONTESTED.includes(body.contested) || !Number.isInteger(body.version)) throw new BadRequest('Expected { contested, note, version }');
  const note = body.note ? String(body.note).slice(0, 2000) : null;
  await ensureDecisionStmt(c.env.DB, itemId).run();
  if (!(await bumpDecisionVersion(c.env.DB, itemId, body.version))) return c.json(await conflict(c.env.DB, itemId), 409);
  await c.env.DB.batch([
    setDecisionStmt(c.env.DB, itemId, body.contested, note),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'decision.save', `item:${itemId}`, null, { contested: body.contested, note }, c.get('now')),
  ]);
  return c.json({ version: body.version + 1 });
});

editRoutes.put('/characters/:name', async (c) => {
  const name = c.req.param('name');
  const body = await c.req.json<{ simProfile?: string | null; active?: boolean }>();
  const s = await loadSnapshot(c.env.DB);
  const ch = s.characters.find((x) => nameKey(x.name) === nameKey(name));
  if (!ch) throw new BadRequest('Unknown raider');
  if (body.simProfile !== undefined && body.simProfile !== null && !(SIM_PROFILES as readonly string[]).includes(body.simProfile)) throw new BadRequest('Unknown sim profile');
  const next = { ...ch, simProfile: body.simProfile === undefined ? ch.simProfile : body.simProfile, active: body.active ?? ch.active };
  await c.env.DB.batch([
    upsertCharacterStmt(c.env.DB, next, c.get('now')),
    auditStmt(c.env.DB, officerName(c.get('viewer')), 'character.save', `character:${ch.name}`, ch, next, c.get('now')),
  ]);
  return c.json(next);
});

editRoutes.put('/settings', async (c) => {
  const body = await c.req.json<{ settings: Record<string, unknown>; version: number }>();
  const s = await loadSnapshot(c.env.DB);
  const next = mergeSettings({ ...s.settings, ...body.settings });
  const r = await c.env.DB.prepare('UPDATE settings SET json = ?, version = version + 1 WHERE id = 1 AND version = ?').bind(JSON.stringify(next), body.version).run();
  if ((r.meta.changes ?? 0) !== 1) return c.json({ error: 'conflict', settings: s.settings, version: s.settingsVersion }, 409);
  await auditStmt(c.env.DB, officerName(c.get('viewer')), 'settings.save', 'settings', s.settings, next, c.get('now')).run();
  return c.json({ settings: next, version: body.version + 1 });
});

editRoutes.put('/items/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  const body = await c.req.json<Partial<Item>>();
  if (!Number.isInteger(itemId) || itemId <= 0 || !body.name || !body.raid || !body.boss) throw new BadRequest('Expected name, raid and boss');
  const s = await loadSnapshot(c.env.DB);
  const before = s.items.find((i) => i.itemId === itemId) ?? null;
  const next: Item = {
    itemId, name: body.name, raid: body.raid, boss: body.boss, slot: body.slot ?? null, armorType: body.armorType ?? null,
    ilvl: body.ilvl ?? null, quality: body.quality ?? 'epic', tokenFor: body.tokenFor ?? before?.tokenFor ?? null, isManual: true,
  };
  await c.env.DB.batch([upsertItemStmt(c.env.DB, next, c.get('now')), auditStmt(c.env.DB, officerName(c.get('viewer')), 'item.save', `item:${itemId}`, before, next, c.get('now'))]);
  return c.json(next);
});

editRoutes.put('/ticks', async (c) => {
  const body = await c.req.json<{ itemId: number; kind: StepKind; character: string; targetPosition: number | null; ticked: boolean }>();
  if (!KINDS.includes(body.kind) || !Number.isInteger(body.itemId) || !body.character) throw new BadRequest('Bad tick');
  const tick = { itemId: body.itemId, kind: body.kind, character: body.character, targetPosition: body.targetPosition ?? null };
  await (body.ticked ? tickStmt(c.env.DB, tick, officerName(c.get('viewer')), c.get('now')) : untickStmt(c.env.DB, tick)).run();
  return c.json({ ok: true });
});
```

`src/worker/index.ts`:
```ts
import { BadRequest, newApp } from './app';
import { checkWrite, resolveViewer } from './auth';
import type { Env } from './env';
import { editRoutes } from './routes/edits';
import { stateRoutes } from './routes/state';

const api = newApp().basePath('/api');
api.use('*', async (c, next) => {
  const viewer = await resolveViewer(c.req.raw, c.env);
  c.set('viewer', viewer);
  c.set('now', new Date().toISOString());
  if (!c.req.path.endsWith('/login')) {
    const refused = checkWrite(c.req.raw, viewer);
    if (refused) return refused;
  }
  await next();
});
api.onError((err, c) => {
  if (err instanceof BadRequest || err instanceof SyntaxError) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong' }, 500);
});
api.route('/', stateRoutes);
api.route('/', editRoutes);
// Task 13 adds: api.route('/imports', importRoutes);  Task 14 adds: api.route('/exports', exportRoutes);

export { api };

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const base = env.BASE_PATH.replace(/\/$/, '');
    if (url.pathname === base) return new Response(null, { status: 301, headers: { Location: `${base}/` } });
    if (!url.pathname.startsWith(`${base}/`)) return new Response('Not found', { status: 404 });
    const inner = new URL(req.url);
    inner.pathname = url.pathname.slice(base.length);
    const forwarded = new Request(inner, req);
    if (inner.pathname.startsWith('/api/')) return api.fetch(forwarded, env, ctx);
    return env.ASSETS.fetch(forwarded);
  },
} satisfies ExportedHandler<Env>;
```

- [ ] **Step 4: Run tests** → `npm run test:worker -- api` PASS. Common failure: the tests share one database inside this file and run in order; keep them in the order written.

- [ ] **Step 5: Commit**
```bash
git add -A && git commit -m "feat(worker): app routing, state, login and audited edit routes"
```

---
### Task 13: Import routes (preview and apply)

**Goal:** `POST /api/imports/:kind/preview` and `/apply` for `loot-csv`, `tmb-characters`, `lyporp-json` and `lyporp-fetch`, sharing the core planners so preview and apply always agree; apply is one D1 batch.

**Files:**
- Create: `src/worker/routes/imports.ts`, `src/worker/simFetch.ts`, `tests/worker/imports.test.ts`, `tests/worker/raw.d.ts`
- Modify: `src/worker/index.ts` (mount `/imports`)

**Acceptance Criteria:**
- [ ] Preview returns `{ summary, errors }` and changes nothing; apply writes, records an `imports` row and an audit row, and returns the same summary
- [ ] `ImportError` (HTML upload, wrong header) returns 400 with the message
- [ ] A TMB characters apply replaces wishlist and prio snapshot, merges received, and clears all checklist ticks
- [ ] `lyporp-fetch` fetches all 21 profile pages from `LYPORP_SIMS_URL` (default `https://lyporp.com/cringe/loot-sims/`), reports per-page failures as errors, and imports the pages that worked
- [ ] Unknown kind → 404

**Verify:** `npm run test:worker -- imports` → all pass

**Steps:**

- [ ] **Step 1: Failing tests**

`tests/worker/imports.test.ts`:
```ts
import { env } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import { fetchSimPages } from '../../src/worker/simFetch';
import { login, put, state } from './helpers';

// Worker tests run inside workerd (no node:fs), so fixtures come in through Vite's ?raw imports.
import lootCsv from '../fixtures/tmb-forever-loot.csv?raw';
import charsJson from '../fixtures/tmb-characters.json?raw';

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
```
Vite handles `?raw` imports natively; TypeScript needs the module type: create `tests/worker/raw.d.ts` (a separate file with no imports, so the wildcard declaration stays global) containing `declare module '*?raw' { const s: string; export default s; }`.

Run → FAIL.

- [ ] **Step 2: Implement sim page fetching**

`src/worker/simFetch.ts`:
```ts
import { ImportError } from '../core/parse/errors';
import { parseLyporpHtml, type ParsedSims } from '../core/parse/lyporpSims';
import { SIM_PROFILES } from '../core/specMap';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchSimPages(baseUrl: string, fetcher: Fetcher = fetch): Promise<ParsedSims> {
  const root = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  const pages = await Promise.all(SIM_PROFILES.map(async (slug) => {
    try {
      const r = await fetcher(`${root}${slug}`, { headers: { Accept: 'text/html' } });
      if (!r.ok) return { slug, error: `${slug}: page returned ${r.status}` };
      return { slug, parsed: parseLyporpHtml(await r.text(), slug) };
    } catch (e) {
      return { slug, error: `${slug}: ${e instanceof Error ? e.message : 'fetch failed'}` };
    }
  }));
  const seenInfo = new Set<number>();
  for (const p of pages) {
    if ('error' in p && p.error) { out.errors.push(p.error); continue; }
    const parsed = (p as { parsed: ParsedSims }).parsed;
    out.results.push(...parsed.results);
    out.errors.push(...parsed.errors);
    for (const info of parsed.itemInfo) if (!seenInfo.has(info.itemId)) { seenInfo.add(info.itemId); out.itemInfo.push(info); }
  }
  if (out.results.length === 0) throw new ImportError(`No sim pages could be read. ${out.errors.join('; ')}`);
  return out;
}
```

- [ ] **Step 3: Implement import routes**

`src/worker/routes/imports.ts`:
```ts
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
```

Modify `src/worker/index.ts`: add `import { importRoutes } from './routes/imports';` and replace the Task 13 comment with `api.route('/imports', importRoutes);`.

- [ ] **Step 4: Run tests** → PASS. **Step 5: Commit**
```bash
git add -A && git commit -m "feat(worker): import preview/apply routes and sim page fetching"
```

---

### Task 14: Export routes

**Goal:** Public download routes for the Gargul text, the sheet CSVs and the TMB checklist JSON.

**Files:**
- Create: `src/worker/routes/exports.ts`, `tests/worker/exports.test.ts`
- Modify: `src/worker/index.ts` (mount `/exports`)

**Acceptance Criteria:**
- [ ] `GET /api/exports/gargul.txt` → `text/plain`, body equals `gargulExport` of the current snapshot
- [ ] `GET /api/exports/items.csv` and `/priority.csv` → `text/csv` with `Content-Disposition: attachment`
- [ ] `GET /api/exports/tmb-checklist` → JSON from `tmbChecklist`

**Verify:** `npm run test:worker -- exports` → all pass

**Steps:**

- [ ] **Step 1: Failing test**

`tests/worker/exports.test.ts`:
```ts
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
```
Run → FAIL.

- [ ] **Step 2: Implement**

`src/worker/routes/exports.ts`:
```ts
import { gargulExport } from '../../core/export/gargul';
import { itemsCsv, priorityCsv } from '../../core/export/sheetCsv';
import { tmbChecklist } from '../../core/export/tmbChecklist';
import { buildIndex } from '../../core/index';
import { newApp } from '../app';
import { loadSnapshot } from '../db';

export const exportRoutes = newApp();

const index = async (db: D1Database) => buildIndex(await loadSnapshot(db));
const csv = (name: string, body: string) => new Response(body, {
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` },
});

exportRoutes.get('/gargul.txt', async (c) => c.text(gargulExport(await index(c.env.DB))));
exportRoutes.get('/items.csv', async (c) => csv('items.csv', itemsCsv(await index(c.env.DB))));
exportRoutes.get('/priority.csv', async (c) => csv('priority.csv', priorityCsv(await index(c.env.DB))));
exportRoutes.get('/tmb-checklist', async (c) => c.json(tmbChecklist(await index(c.env.DB))));
```

Modify `src/worker/index.ts`: add `import { exportRoutes } from './routes/exports';` and `api.route('/exports', exportRoutes);`.

- [ ] **Step 3: Run tests** → PASS (`npm test` runs core and worker suites; all green). **Step 4: Commit**
```bash
git add -A && git commit -m "feat(worker): Gargul, sheet CSV and TMB checklist downloads"
```

---
### Task 15: Web shell, theme, API client and store

**Goal:** The SPA frame: Lyporp "Raid Console" theme, header with tabs and sign-in state, hash routing, an API client, and a store that loads the snapshot and derives the core index.

**Files:**
- Create: `src/web/index.html`, `src/web/main.ts`, `src/web/theme.css`, `src/web/App.svelte`, `src/web/lib/api.ts`, `src/web/lib/store.svelte.ts`, `src/web/screens/Placeholder.svelte`, `.dev.vars.example`

**Acceptance Criteria:**
- [ ] `npm run build` produces `dist/web/index.html` with relative asset URLs (`./assets/...`)
- [ ] `npm run typecheck` reports 0 errors
- [ ] Locally (`wrangler dev`), `http://localhost:8787/cringe/loot-council/` shows the header with tabs Items, Fairness, Roster, Imports, Exports, Settings; tabs switch via `#/...`; passphrase sign-in shows "Signed in as <name> · Officer"

**Verify:** `npm run build && npm run typecheck` → success; then the manual check in Step 6

**Steps:**

- [ ] **Step 1: HTML entry and theme**

`src/web/index.html`:
```html
<!doctype html>
<html lang="en" data-kind="tool">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Loot council · &lt;Cringe&gt;</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..100,500..700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500&display=swap">
  <script>const whTooltips = { colorLinks: false, iconizeLinks: true, renameLinks: false };</script>
  <script src="https://wow.zamimg.com/js/tooltips.js"></script>
</head>
<body>
  <div id="app"></div>
  <script type="module" src="./main.ts"></script>
</body>
</html>
```

`src/web/main.ts`:
```ts
import { mount } from 'svelte';
import App from './App.svelte';
import './theme.css';

mount(App, { target: document.getElementById('app')! });
```

`src/web/theme.css` (tokens copied from Lyporp's `cringe.css` tool theme, `:root[data-kind="tool"]`):
```css
:root {
  --bg: #110D0A; --bg-2: #0E0B08; --panel: #1A1511; --panel-2: #221C16;
  --line: #30271D; --line-2: #43372A;
  --ink: #ECE3D2; --ink-2: #C4B79F; --ink-3: #A3957E;
  --gold: #E3AE4C; --gold-2: #A07A36; --gold-hover: #F0C572; --on-gold: #110D0A;
  --rubric: #E0705C; --todo: #C9A8D8; --ok: #8FB86A; --warn: #E0A83A; --epic: #b86dff;
  --font-display: "Archivo", system-ui, sans-serif; --font-body: "Inter", system-ui, sans-serif; --font-num: "JetBrains Mono", ui-monospace, monospace;
  --radius: 6px;
  color-scheme: dark;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font-family: var(--font-body); font-size: 14px; }
a { color: var(--gold); } a:hover { color: var(--gold-hover); }
h1, h2, h3 { font-family: var(--font-display); margin: 0; }
h1 { font-size: 32px; } h2 { font-size: 18px; } h3 { font-size: 14px; }
.kicker { font: 600 12px var(--font-display); letter-spacing: .14em; text-transform: uppercase; color: var(--ink-3); }
.num { font-family: var(--font-num); font-weight: 500; }
.muted { color: var(--ink-3); }
.panel { background: var(--panel); border: 1px solid var(--line-2); border-radius: var(--radius); padding: 18px; }
.btn { background: var(--gold); color: var(--on-gold); border: 0; border-radius: 8px; padding: 8px 14px; font: 700 13px var(--font-body); cursor: pointer; min-height: 36px; }
.btn.ghost { background: transparent; color: var(--ink-2); border: 1px solid var(--line-2); }
.btn:disabled { opacity: .5; cursor: default; }
.chip { background: transparent; color: var(--ink-2); border: 1px solid var(--line-2); border-radius: 99px; padding: 6px 14px; font: 600 13px var(--font-body); cursor: pointer; }
.chip[aria-pressed="true"] { background: var(--panel-2); color: var(--gold); border-color: var(--gold-2); }
.tag { display: inline-block; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 99px; border: 1px solid var(--line-2); color: var(--ink-2); }
.tag.gold { color: var(--gold); border-color: var(--gold-2); } .tag.ok { color: var(--ok); border-color: #4f6a3c; }
.tag.todo { color: var(--todo); border-color: #6b5a76; } .tag.warn { color: var(--warn); border-color: #7a5d22; }
input, select, textarea { background: var(--bg); color: var(--ink); border: 1px solid var(--line-2); border-radius: var(--radius); padding: 8px 10px; font: inherit; }
table.t { width: 100%; border-collapse: separate; border-spacing: 0; }
table.t th { font: 600 11px var(--font-display); text-transform: uppercase; letter-spacing: .1em; color: var(--ink-3); text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line-2); }
table.t td, table.t tbody th { padding: 9px 10px; border-bottom: 1px solid var(--line); text-align: left; font-weight: 400; }
table.t tbody tr:last-child td, table.t tbody tr:last-child th { border-bottom: 0; }
table.t tbody tr.clickable { cursor: pointer; } table.t tbody tr.clickable:hover, table.t tbody tr.selected { background: var(--panel-2); }
.bar { flex: 1; height: 6px; background: var(--line); border-radius: 3px; position: relative; }
.bar > span { display: block; height: 6px; border-radius: 3px; }
.item-name { color: var(--epic); font-weight: 600; }
.cls-warrior { color: #C69B6D; } .cls-paladin { color: #F48CBA; } .cls-hunter { color: #AAD372; } .cls-rogue { color: #FFF468; }
.cls-priest { color: #FFFFFF; } .cls-shaman { color: #4A9EFF; } .cls-mage { color: #3FC7EB; } .cls-warlock { color: #8788EE; } .cls-druid { color: #FF7C0A; }
.toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--panel-2); border: 1px solid var(--gold-2); padding: 10px 16px; border-radius: var(--radius); z-index: 10; }
.layout { display: flex; flex-wrap: wrap; gap: 24px; padding: 24px 28px; max-width: 1440px; margin: 0 auto; }
.layout > main { flex: 999 1 560px; min-width: 0; }
.layout > aside { flex: 1 1 360px; max-width: 440px; align-self: flex-start; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
```

- [ ] **Step 2: API client**

`src/web/lib/api.ts`:
```ts
import type { ChecklistItem } from '../../core/export/tmbChecklist';
import type { Contested, Item, OrderGroups, Settings, Snapshot, StepKind } from '../../core/types';

export interface Me { officer: boolean; who: string | null; authError?: string; authMode: 'lyporp' | 'access' | 'passphrase'; loginUrl: string | null }
export interface ImportResult { summary: string[]; errors: string[] }
export type ImportKind = 'loot-csv' | 'tmb-characters' | 'lyporp-json' | 'lyporp-fetch';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) { super(message); }
}

// Relative to the page, so it works under any base path.
const apiBase = () => new URL('api/', location.href.split('#')[0]).toString();

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(apiBase() + path, {
    method, credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error ?? `Request failed (${r.status})`, data);
  return data as T;
}

export const api = {
  me: () => call<Me>('GET', 'me'),
  state: () => call<Snapshot>('GET', 'state'),
  login: (name: string, passphrase: string) => call<Me>('POST', 'login', { name, passphrase }),
  logout: () => call('POST', 'logout', {}),
  saveOrder: (itemId: number, groups: OrderGroups, version: number) => call<{ version: number }>('PUT', `orders/${itemId}`, { groups, version }),
  saveDecision: (itemId: number, contested: Contested, note: string | null, version: number) => call<{ version: number }>('PUT', `decisions/${itemId}`, { contested, note, version }),
  saveCharacter: (name: string, patch: { simProfile?: string | null; active?: boolean }) => call('PUT', `characters/${encodeURIComponent(name)}`, patch),
  saveSettings: (settings: Partial<Settings>, version: number) => call<{ settings: Settings; version: number }>('PUT', 'settings', { settings, version }),
  saveItem: (item: Partial<Item> & { itemId: number }) => call<Item>('PUT', `items/${item.itemId}`, item),
  tick: (t: { itemId: number; kind: StepKind; character: string; targetPosition: number | null; ticked: boolean }) => call('PUT', 'ticks', t),
  importPreview: (kind: ImportKind, text: string, filename?: string) => call<ImportResult>('POST', `imports/${kind}/preview`, { text, filename }),
  importApply: (kind: ImportKind, text: string, filename?: string) => call<ImportResult>('POST', `imports/${kind}/apply`, { text, filename }),
  checklist: () => call<ChecklistItem[]>('GET', 'exports/tmb-checklist'),
  gargul: async () => (await fetch(apiBase() + 'exports/gargul.txt')).text(),
  exportUrl: (name: 'items.csv' | 'priority.csv') => apiBase() + `exports/${name}`,
};
```

- [ ] **Step 3: Store**

`src/web/lib/store.svelte.ts`:
```ts
import { fairness } from '../../core/fairness';
import { buildIndex } from '../../core/index';
import type { Contested, OrderGroups, Settings, Snapshot } from '../../core/types';
import { api, ApiError, type Me } from './api';

class Store {
  snapshot = $state<Snapshot | null>(null);
  me = $state<Me>({ officer: false, who: null, authMode: 'passphrase', loginUrl: null });
  toast = $state<string | null>(null);
  selectedItem = $state<number | null>(null);
  ix = $derived(this.snapshot ? buildIndex(this.snapshot) : null);
  report = $derived(this.ix ? fairness(this.ix) : null);

  async load() {
    const [me, snapshot] = await Promise.all([api.me(), api.state()]);
    this.me = me;
    this.snapshot = snapshot;
  }

  say(msg: string) {
    this.toast = msg;
    setTimeout(() => { if (this.toast === msg) this.toast = null; }, 4000);
  }

  private version(itemId: number) {
    return this.snapshot?.decisions.find((d) => d.itemId === itemId)?.version ?? 0;
  }

  /** Runs a write, reloads, and turns a version conflict into a message. Returns true if saved. */
  private async write(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
    try {
      await fn();
      if (ok) this.say(ok);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) this.say('Another officer saved this first. Showing their version; redo your change on it.');
      else this.say(e instanceof Error ? e.message : 'Save failed');
      return false;
    } finally {
      await this.load();
    }
  }

  saveOrder(itemId: number, groups: OrderGroups) { return this.write(() => api.saveOrder(itemId, groups, this.version(itemId)), 'Loot order saved'); }
  saveDecision(itemId: number, contested: Contested, note: string | null) { return this.write(() => api.saveDecision(itemId, contested, note, this.version(itemId))); }
  saveCharacter(name: string, patch: { simProfile?: string | null; active?: boolean }) { return this.write(() => api.saveCharacter(name, patch)); }
  saveSettings(patch: Partial<Settings>) { return this.write(() => api.saveSettings(patch, this.snapshot?.settingsVersion ?? 0), 'Settings saved'); }
}

export const store = new Store();
```

- [ ] **Step 4: App shell**

`src/web/screens/Placeholder.svelte` (replaced screen by screen in Tasks 16-19):
```svelte
<script lang="ts">let { name }: { name: string } = $props();</script>
<div class="layout"><main><h1>{name}</h1><p class="muted">Coming soon.</p></main></div>
```

`src/web/App.svelte`:
```svelte
<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from './lib/api';
  import { store } from './lib/store.svelte';
  import Placeholder from './screens/Placeholder.svelte';

  const TABS = [['items', 'Items'], ['fairness', 'Fairness'], ['roster', 'Roster'], ['imports', 'Imports'], ['exports', 'Exports'], ['settings', 'Settings']] as const;
  type Tab = (typeof TABS)[number][0];
  const fromHash = (): Tab => (TABS.find(([k]) => location.hash === `#/${k}`)?.[0] ?? 'items');
  let tab = $state<Tab>(fromHash());
  let loginName = $state(''), loginPass = $state(''), showLogin = $state(false), loadError = $state<string | null>(null);

  onMount(() => {
    const onHash = () => (tab = fromHash());
    window.addEventListener('hashchange', onHash);
    store.load().catch((e) => (loadError = e.message));
    return () => window.removeEventListener('hashchange', onHash);
  });

  async function login(e: SubmitEvent) {
    e.preventDefault();
    try { await api.login(loginName, loginPass); showLogin = false; await store.load(); } catch (err) { store.say((err as Error).message); }
  }
  async function logout() { await api.logout(); await store.load(); }
  const lyporpLogin = () => `${store.me.loginUrl}?next=${encodeURIComponent(location.pathname + location.hash)}`;
</script>

<header class="top">
  <a class="brand" href="#/items">&lt;Cringe&gt; <span>· Loot council</span></a>
  <nav aria-label="Loot council">
    {#each TABS as [key, label]}
      <a href={`#/${key}`} aria-current={tab === key ? 'page' : undefined}>{label}</a>
    {/each}
  </nav>
  <div class="who">
    {#if store.me.officer}
      Signed in as {store.me.who} <span class="tag gold">Officer</span>
      {#if store.me.authMode === 'passphrase'}<button class="btn ghost" onclick={logout}>Sign out</button>{/if}
    {:else if store.me.authError}
      <span class="tag warn">{store.me.authError}</span>
    {:else if store.me.authMode === 'lyporp' && store.me.loginUrl}
      <a class="btn" href={lyporpLogin()}>Sign in with Discord</a>
    {:else if store.me.authMode === 'passphrase'}
      <button class="btn ghost" onclick={() => (showLogin = !showLogin)}>Officer sign in</button>
    {/if}
  </div>
</header>

{#if showLogin}
  <form class="login panel" onsubmit={login}>
    <label>Your name <input bind:value={loginName} required maxlength="40" autocomplete="username"></label>
    <label>Officer passphrase <input bind:value={loginPass} type="password" required autocomplete="current-password"></label>
    <button class="btn">Sign in</button>
  </form>
{/if}

{#if loadError}
  <div class="layout"><main><p class="tag warn">Could not load: {loadError}</p></main></div>
{:else if !store.snapshot}
  <div class="layout"><main><p class="muted">Loading…</p></main></div>
{:else}
  {#key tab}<Placeholder name={TABS.find(([k]) => k === tab)![1]} />{/key}
{/if}

{#if store.toast}<div class="toast" role="status">{store.toast}</div>{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 24px; padding: 14px 28px; border-bottom: 1px solid var(--line); background: rgba(17,13,10,.95); }
  .brand { font: 700 18px var(--font-display); text-decoration: none; }
  .brand span { color: var(--ink-3); font-weight: 500; }
  nav { display: flex; flex-wrap: wrap; gap: 4px; font: 600 14px var(--font-display); }
  nav a { padding: 8px 14px; border-radius: var(--radius); color: var(--ink-2); text-decoration: none; }
  nav a[aria-current="page"] { background: #2A2118; color: var(--gold); }
  .who { margin-left: auto; display: flex; align-items: center; gap: 10px; color: var(--ink-2); font-size: 13px; }
  .login { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 16px 28px; }
  .login label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
</style>
```

- [ ] **Step 5: Local dev settings**

`.dev.vars.example` (copy to `.dev.vars`, which is git-ignored):
```
AUTH_MODE=passphrase
OFFICER_PASSPHRASE=change-me
SESSION_SECRET=any-long-random-string
```
Dev loop: terminal 1 `npx vite build --watch`; terminal 2 `npm run db:migrate:local && npx wrangler dev`. Open `http://localhost:8787/cringe/loot-council/`.

- [ ] **Step 6: Verify**

Run `npm run build && npm run typecheck` → success, and `grep -o 'src="./assets' dist/web/index.html` prints a match. Then start the dev loop. Note that `Secure` cookies are accepted on `http://localhost` by current browsers; if sign-in does not stick, use `wrangler dev --local-protocol https`. Check by hand: header shows the six tabs; clicking each updates the URL hash and the title; "Officer sign in" with the `.dev.vars` passphrase shows "Signed in as <name> Officer".

- [ ] **Step 7: Commit**
```bash
git add -A && git commit -m "feat(web): app shell, theme, API client and store"
```

---
### Task 16: Items screen, item drawer and loot-order editor

**Goal:** Layout A from the mockup: filterable items table grouped by boss (Item, Slot, Demand, Want), and a drawer with the contested toggle, the drag-to-reorder loot order with live fairness deltas, who wants it, and the officer note.

**Files:**
- Create: `src/web/screens/Items.svelte`, `src/web/screens/ItemDrawer.svelte`, `src/web/screens/OrderEditor.svelte`
- Modify: `src/web/App.svelte` (render `Items` for the items tab)

**Acceptance Criteria:**
- [ ] Table rows show only the configured raid's items, grouped by boss, highest score first; chips filter contested (effective yes), needs discussion, undecided (decision auto); chips show counts; boss select and search filter rows
- [ ] Demand bar is gold at or above `contestedAt`, green at or below `uncontestedAt`, amber between
- [ ] Clicking a row opens the drawer; the contested toggle saves the decision; the note (officers only) saves on blur
- [ ] An item with no saved order shows the suggested order labelled "Suggested, not saved"; officers can drag rows, use Up/Down buttons, tie with the row above, untie, remove, and add any active raider; Save and Reset appear only when the order differs from what is saved
- [ ] While the order differs, every raider whose fairness score would change is listed as "name before → after" with the roster average
- [ ] Received raiders show struck through with the date and are not counted in positions
- [ ] Non-officers see everything read-only (no buttons, no drag)

**Verify:** `npm run build && npm run typecheck` → success; then the manual check in Step 4

**Steps:**

- [ ] **Step 1: Items table**

`src/web/screens/Items.svelte`:
```svelte
<script lang="ts">
  import { contestedScore, effectiveContested, needsDiscussion, wants } from '../../core/score';
  import { store } from '../lib/store.svelte';
  import ItemDrawer from './ItemDrawer.svelte';

  type Filter = 'all' | 'contested' | 'discussion' | 'undecided';
  let filter = $state<Filter>('all');
  let boss = $state('all');
  let q = $state('');

  const settings = $derived(store.snapshot!.settings);
  const rows = $derived.by(() => {
    const ix = store.ix!;
    return ix.snapshot.items.filter((i) => i.raid === settings.raid).map((item) => ({
      item,
      score: contestedScore(ix, item),
      want: wants(ix, item).length,
      contested: effectiveContested(ix, item),
      discussion: needsDiscussion(ix, item),
      undecided: (ix.decision(item.itemId)?.contested ?? 'auto') === 'auto',
    }));
  });
  const counts = $derived({
    contested: rows.filter((r) => r.contested).length,
    discussion: rows.filter((r) => r.discussion).length,
    undecided: rows.filter((r) => r.undecided).length,
  });
  const bosses = $derived([...new Set(rows.map((r) => r.item.boss))]);
  const visible = $derived(rows.filter((r) =>
    (filter === 'all' || (filter === 'contested' && r.contested) || (filter === 'discussion' && r.discussion) || (filter === 'undecided' && r.undecided)) &&
    (boss === 'all' || r.item.boss === boss) &&
    (!q || r.item.name.toLowerCase().includes(q.toLowerCase()))));
  const groups = $derived(bosses
    .map((b) => ({ boss: b, rows: visible.filter((r) => r.item.boss === b).sort((x, y) => y.score - x.score) }))
    .filter((g) => g.rows.length > 0));

  const barColor = (score: number) => (score >= settings.contestedAt ? 'var(--gold)' : score <= settings.uncontestedAt ? 'var(--ok)' : 'var(--warn)');
  const barWidth = (score: number) => Math.min(100, (score / (settings.contestedAt * 2)) * 100);
  const slotText = (i: { slot: string | null; armorType: string | null }) => [i.slot, i.armorType].filter(Boolean).join(' · ') || '—';
  const toggle = (f: Filter) => (filter = filter === f ? 'all' : f);
</script>

<div class="layout">
  <main>
    <div class="kicker">{settings.raid}{settings.raidGroupName ? ` · ${settings.raidGroupName}` : ''}</div>
    <h1 style="margin: 4px 0 16px">Items</h1>
    <div class="filters">
      <label class="muted">Boss
        <select bind:value={boss}><option value="all">All bosses</option>{#each bosses as b}<option value={b}>{b}</option>{/each}</select>
      </label>
      <button class="chip" aria-pressed={filter === 'contested'} onclick={() => toggle('contested')}>Contested · {counts.contested}</button>
      <button class="chip" aria-pressed={filter === 'discussion'} onclick={() => toggle('discussion')}>Needs discussion · {counts.discussion}</button>
      <button class="chip" aria-pressed={filter === 'undecided'} onclick={() => toggle('undecided')}>Undecided · {counts.undecided}</button>
      <input type="search" aria-label="Search items" placeholder="Search items" bind:value={q} class="search">
    </div>

    {#if groups.length === 0}
      <p class="muted">No items match. {rows.length === 0 ? 'Import the TMB loot table on the Imports tab.' : ''}</p>
    {/if}
    {#each groups as g (g.boss)}
      <h2 class="boss">{g.boss} <span class="muted">· {g.rows.length} drops</span></h2>
      <div class="tablebox">
        <table class="t">
          <thead><tr>
            <th scope="col" style="width:44%">Item</th><th scope="col" style="width:20%">Slot</th>
            <th scope="col" style="width:26%">Demand</th><th scope="col" style="width:10%">Want</th>
          </tr></thead>
          <tbody>
            {#each g.rows as r (r.item.itemId)}
              <tr class="clickable" class:selected={store.selectedItem === r.item.itemId} onclick={() => (store.selectedItem = r.item.itemId)}>
                <th scope="row">
                  <button class="linklike item-name" onclick={() => (store.selectedItem = r.item.itemId)}>{r.item.name}</button>
                  <a class="wh" href={`https://www.wowhead.com/forever/item=${r.item.itemId}`} target="_blank" rel="noopener" onclick={(e) => e.stopPropagation()} aria-label={`${r.item.name} on Wowhead`}>↗</a>
                </th>
                <td class="muted">{slotText(r.item)}</td>
                <td><div class="demand"><div class="bar"><span style={`width:${barWidth(r.score)}%;background:${barColor(r.score)}`}></span></div><span class="num">{r.score.toFixed(1)}</span></div></td>
                <td class="num">{r.want}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/each}
  </main>
  {#if store.selectedItem !== null && store.ix?.item(store.selectedItem)}
    <aside>{#key store.selectedItem}<ItemDrawer itemId={store.selectedItem} />{/key}</aside>
  {/if}
</div>

<style>
  .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 16px; }
  .filters label { display: flex; align-items: center; gap: 8px; }
  .search { margin-left: auto; min-width: 200px; }
  .boss { margin: 18px 0 6px; font-size: 16px; color: var(--ink-2); }
  .tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
  .demand { display: flex; align-items: center; gap: 8px; }
  .linklike { background: none; border: 0; padding: 0; font: inherit; cursor: pointer; text-align: left; }
  .wh { margin-left: 6px; text-decoration: none; font-size: 12px; }
</style>
```

- [ ] **Step 2: Drawer**

`src/web/screens/ItemDrawer.svelte`:
```svelte
<script lang="ts">
  import { effectiveContested, suggestion, wants } from '../../core/score';
  import type { Contested } from '../../core/types';
  import { store } from '../lib/store.svelte';
  import OrderEditor from './OrderEditor.svelte';

  let { itemId }: { itemId: number } = $props();
  const ix = $derived(store.ix!);
  const item = $derived(ix.item(itemId)!);
  const decision = $derived(ix.decision(itemId));
  const contested = $derived<Contested>(decision?.contested ?? 'auto');
  const isContested = $derived(effectiveContested(ix, item));
  const sugg = $derived(suggestion(ix, item));
  const wanters = $derived(wants(ix, item));
  let note = $state('');
  $effect(() => { note = decision?.note ?? ''; });

  const LABEL = { need: 'Need', if_free: 'If free', pass: 'Pass' } as const;
  const OPTIONS: [Contested, string][] = [['yes', 'Contested'], ['no', 'Not contested'], ['auto', 'Auto']];
  const setContested = (c: Contested) => store.saveDecision(itemId, c, decision?.note ?? null);
  const saveNote = () => { if ((decision?.note ?? '') !== note) store.saveDecision(itemId, contested, note || null); };
  const header = $derived([item.boss, [item.slot, item.armorType].filter(Boolean).join(' · '), item.ilvl ? `ilvl ${item.ilvl}` : ''].filter(Boolean).join(' · '));
</script>

<section class="panel drawer">
  <div class="kicker">{header}</div>
  <h2 class="item-name" style="font-size:22px;margin:4px 0 12px">{item.name}</h2>
  {#if item.tokenFor?.length}<p class="muted small">Tier token: demand includes {item.tokenFor.length} class pieces.</p>{/if}

  <div class="seg" role="group" aria-label="Contested">
    {#each OPTIONS as [value, label]}
      <button aria-pressed={contested === value} disabled={!store.me.officer} onclick={() => setContested(value)}>{label}</button>
    {/each}
  </div>
  {#if contested === 'auto'}<p class="muted small">Auto: suggestion is <strong>{sugg}</strong>.</p>{/if}

  {#if isContested}
    <OrderEditor {itemId} />
  {:else}
    <p class="muted small">Not contested: no loot order. Goes to whoever needs it in raid.</p>
  {/if}

  <h3 style="margin:18px 0 8px">Who wants it</h3>
  {#if wanters.length === 0}<p class="muted small">Nobody on the roster, by sims or wishlists.</p>{/if}
  <ul class="wants">
    {#each wanters as w (w.character.name)}
      <li>
        <span class={`cls-${w.character.class}`} style="font-weight:600">{w.character.name}</span>
        <span class="muted">
          {#if w.sim}{LABEL[w.sim.rating]} {w.sim.gain >= 0 ? '+' : ''}{w.sim.gain.toFixed(1)} {w.sim.metric.toUpperCase()}{/if}
          {#if w.wish} · {w.wish.isOffspec ? 'OS' : `WL #${w.wish.rank}`}{/if}
        </span>
        {#if w.sim && w.sim.rating !== 'pass' && !w.wish}<span class="tag todo">No wishlist</span>{/if}
        {#if w.wish && w.sim?.rating === 'pass'}<span class="tag todo">Sims say Pass</span>{/if}
      </li>
    {/each}
  </ul>

  {#if store.me.officer}
    <label class="note">Officer note
      <textarea rows="3" bind:value={note} onblur={saveNote} maxlength="2000"></textarea>
    </label>
  {/if}
</section>

<style>
  .drawer { display: flex; flex-direction: column; }
  .small { font-size: 13px; margin: 6px 0; }
  .seg { display: flex; border: 1px solid var(--line-2); border-radius: var(--radius); overflow: hidden; margin-bottom: 8px; }
  .seg button { flex: 1; padding: 9px; background: transparent; color: var(--ink-2); border: 0; border-left: 1px solid var(--line-2); font: 600 13px var(--font-body); cursor: pointer; min-height: 40px; }
  .seg button:first-child { border-left: 0; }
  .seg button[aria-pressed="true"] { background: var(--gold); color: var(--on-gold); }
  .wants { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .wants li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .note { display: flex; flex-direction: column; gap: 6px; margin-top: 18px; font: 600 12px var(--font-display); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
  .note textarea { text-transform: none; letter-spacing: 0; font: 400 13px var(--font-body); }
</style>
```

- [ ] **Step 3: Loot-order editor**

`src/web/screens/OrderEditor.svelte`:
```svelte
<script lang="ts">
  import { whatIf } from '../../core/fairness';
  import { nameKey } from '../../core/names';
  import { groupsFromEntries, rank } from '../../core/positions';
  import { suggestOrder } from '../../core/suggest';
  import type { OrderGroups } from '../../core/types';
  import { store } from '../lib/store.svelte';

  let { itemId }: { itemId: number } = $props();
  const ix = $derived(store.ix!);
  const officer = $derived(store.me.officer);
  const saved = $derived(groupsFromEntries(ix.orderOf(itemId)));
  let groups = $state<OrderGroups>([]);
  $effect(() => { groups = (saved.length ? saved : suggestOrder(ix, itemId)).map((g) => [...g]); });

  const isSuggestion = $derived(saved.length === 0 && groups.length > 0);
  const dirty = $derived(JSON.stringify(groups) !== JSON.stringify(saved));
  const ranked = $derived(rank(groups.map((g) => g.filter((n) => !ix.hasReceived(n, itemId)))));
  const positionOf = (i: number) => {
    const live = groups.slice(0, i).filter((g) => g.some((n) => !ix.hasReceived(n, itemId))).length;
    return ranked[live]?.position ?? null;
  };
  const deltas = $derived(dirty ? whatIf(store.snapshot!, itemId, groups) : []);
  const average = $derived(store.report?.average ?? 0);
  const receivedOn = (n: string) => store.snapshot!.received.find((r) => r.itemId === itemId && nameKey(r.character) === nameKey(n))?.receivedAt;
  const listed = $derived(new Set(groups.flat().map(nameKey)));
  const candidates = $derived(ix.activeChars.map((c) => c.name).filter((n) => !listed.has(nameKey(n))).sort());
  let addName = $state('');
  let dragFrom = $state<number | null>(null);

  function move(from: number, to: number) {
    if (to < 0 || to >= groups.length || from === to) return;
    const g = [...groups]; const [x] = g.splice(from, 1); g.splice(to, 0, x!); groups = g;
  }
  function tieWithAbove(i: number) {
    if (i === 0) return;
    const g = [...groups]; g[i - 1] = [...g[i - 1]!, ...g[i]!]; g.splice(i, 1); groups = g;
  }
  function untie(i: number) {
    const g = [...groups]; const grp = [...g[i]!]; const last = grp.pop()!; g[i] = grp; g.splice(i + 1, 0, [last]); groups = g;
  }
  function remove(name: string) { groups = groups.map((g) => g.filter((n) => n !== name)).filter((g) => g.length > 0); }
  function add() { if (addName) { groups = [...groups, [addName]]; addName = ''; } }
  const reset = () => (groups = (saved.length ? saved : suggestOrder(ix, itemId)).map((g) => [...g]));
  const clsOf = (n: string) => `cls-${ix.char(n)?.class ?? ''}`;
</script>

<h3 style="margin:14px 0 8px">Loot order
  {#if isSuggestion}<span class="tag warn">Suggested, not saved</span>{:else if officer}<span class="muted" style="font-weight:500"> · drag to reorder</span>{/if}
</h3>

<ol class="order">
  {#each groups as g, i (g.join('|'))}
    <li draggable={officer} class:dragging={dragFrom === i}
        ondragstart={() => (dragFrom = i)} ondragend={() => (dragFrom = null)}
        ondragover={(e) => officer && e.preventDefault()}
        ondrop={(e) => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); dragFrom = null; }}>
      {#if officer}<span class="grip" aria-hidden="true">⋮⋮</span>{/if}
      <span class="num pos">{positionOf(i) ?? '–'}</span>
      <span class="names">
        {#each g as n, j}
          {#if j > 0}<span class="muted small">tied</span>{/if}
          {#if ix.hasReceived(n, itemId)}
            <s class="muted">{n}</s><span class="muted small">Received {receivedOn(n)}</span>
          {:else}
            <span class={clsOf(n)} style="font-weight:600">{n}</span>
          {/if}
          {#if officer}<button class="x" aria-label={`Remove ${n}`} onclick={() => remove(n)}>×</button>{/if}
        {/each}
      </span>
      {#if officer}
        <span class="ctl">
          <button aria-label="Move up" onclick={() => move(i, i - 1)} disabled={i === 0}>↑</button>
          <button aria-label="Move down" onclick={() => move(i, i + 1)} disabled={i === groups.length - 1}>↓</button>
          <button onclick={() => tieWithAbove(i)} disabled={i === 0}>Tie ↑</button>
          {#if g.length > 1}<button onclick={() => untie(i)}>Untie</button>{/if}
        </span>
      {/if}
    </li>
  {/each}
</ol>

{#if officer}
  <div class="add">
    <select bind:value={addName} aria-label="Add raider"><option value="">Add raider…</option>{#each candidates as n}<option value={n}>{n}</option>{/each}</select>
    <button class="btn ghost" onclick={add} disabled={!addName}>Add</button>
  </div>
{/if}

{#if deltas.length}
  <div class="whatif">
    <div class="kicker">If saved · roster average {average.toFixed(2)}</div>
    {#each deltas as d (d.name)}
      <div><span class={clsOf(d.name)} style="font-weight:600">{d.name}</span> <span class="num">{d.before.toFixed(2)} → {d.after.toFixed(2)}</span></div>
    {/each}
  </div>
{/if}

{#if officer && (dirty || isSuggestion)}
  <div class="actions">
    <button class="btn" onclick={() => store.saveOrder(itemId, groups)}>Save order</button>
    {#if dirty && !isSuggestion}<button class="btn ghost" onclick={reset}>Reset</button>{/if}
  </div>
{/if}

<style>
  .order { list-style: none; margin: 0 0 10px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .order li { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius); padding: 8px 10px; }
  .order li.dragging { opacity: .5; }
  .grip { color: var(--ink-3); cursor: grab; }
  .pos { color: var(--gold); width: 18px; }
  .names { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; }
  .small { font-size: 12px; }
  .x, .ctl button { background: transparent; border: 1px solid var(--line-2); color: var(--ink-2); border-radius: 4px; padding: 2px 6px; cursor: pointer; font: 600 12px var(--font-body); min-height: 28px; }
  .ctl { display: flex; gap: 4px; }
  .add { display: flex; gap: 8px; margin-bottom: 10px; }
  .whatif { background: var(--panel-2); border: 1px solid var(--gold-2); border-radius: var(--radius); padding: 10px 12px; font-size: 13px; display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
  .actions { display: flex; gap: 8px; }
</style>
```

Modify `src/web/App.svelte`: add `import Items from './screens/Items.svelte';` and replace
`{#key tab}<Placeholder name={TABS.find(([k]) => k === tab)![1]} />{/key}` with:
```svelte
  {#if tab === 'items'}<Items />
  {:else}{#key tab}<Placeholder name={TABS.find(([k]) => k === tab)![1]} />{/key}{/if}
```

- [ ] **Step 4: Verify**

`npm run build && npm run typecheck` → success. With the dev loop running and the database seeded (Imports tab arrives in Task 19; until then seed with curl, signed in, cookie from the browser's dev tools):
```bash
B=http://localhost:8787/cringe/loot-council/api; C='lc_session=<value>'
curl -s -X POST "$B/imports/loot-csv/apply" -H 'Content-Type: application/json' -H 'Origin: http://localhost:8787' -H "Cookie: $C" \
  --data-binary @<(node -e 'process.stdout.write(JSON.stringify({text: require("fs").readFileSync("tests/fixtures/tmb-forever-loot.csv","utf8")}))')
curl -s -X POST "$B/imports/tmb-characters/apply" -H 'Content-Type: application/json' -H 'Origin: http://localhost:8787' -H "Cookie: $C" \
  --data-binary @<(node -e 'process.stdout.write(JSON.stringify({text: require("fs").readFileSync("tests/fixtures/tmb-characters.json","utf8")}))')
curl -s -X POST "$B/imports/lyporp-fetch/apply" -H 'Content-Type: application/json' -H 'Origin: http://localhost:8787' -H "Cookie: $C" -d '{}'
```
Check by hand against the mockup (https://claude.ai/artifact/Hebw6GGHxDH5UrGRm8aBLH, layout A): the table, chips and counts; open an item; set it Contested; the suggested order appears; drag a raider, see the what-if lines; Save; reload the page and the order persists; open the page in a private window (not signed in) and confirm nothing is editable and the note is absent.

- [ ] **Step 5: Commit**
```bash
git add -A && git commit -m "feat(web): items table, item drawer and loot-order editor with what-if"
```

---
### Task 17: Fairness screen

**Goal:** The Fairness view from the mockup: roster average and outlier counts, a raider table with score bar and average marker, a selected-raider panel listing their positions, and inline position weights.

**Files:**
- Create: `src/web/screens/Fairness.svelte`
- Modify: `src/web/App.svelte` (render `Fairness` for the fairness tab)

**Acceptance Criteria:**
- [ ] Tiles show the roster average (2 decimals), the number of raiders well ahead, and the number well behind, using `store.report`
- [ ] Each raider row shows a bar scaled to the highest score, a tick at the average, the score (gold normal, amber when ahead, lilac when behind), #1, #2, top-3, wants and received counts
- [ ] Clicking a raider shows their positions (item name, position, "tied" when tieSize > 1, value), best first
- [ ] Officers can edit #1/#2/#3/#4+ weights; saving updates every number on the page

**Verify:** `npm run build && npm run typecheck` → success; then compare against the Fairness artboard of the mockup with seeded data

**Steps:**

- [ ] **Step 1: Write the screen**

`src/web/screens/Fairness.svelte`:
```svelte
<script lang="ts">
  import { store } from '../lib/store.svelte';

  const report = $derived(store.report!);
  const ix = $derived(store.ix!);
  const settings = $derived(store.snapshot!.settings);
  const max = $derived(Math.max(0.0001, ...report.raiders.map((r) => r.score)));
  let selected = $state<string | null>(null);
  const sel = $derived(report.raiders.find((r) => r.name === selected) ?? null);
  const ahead = $derived(new Set(report.ahead));
  const behind = $derived(new Set(report.behind));
  const tone = (n: string) => (ahead.has(n) ? 'var(--warn)' : behind.has(n) ? 'var(--todo)' : 'var(--gold)');

  let w = $state({ pos1: 0, pos2: 0, pos3: 0, posRest: 0 });
  $effect(() => { w = { pos1: settings.pos1, pos2: settings.pos2, pos3: settings.pos3, posRest: settings.posRest }; });
  const weightsDirty = $derived(w.pos1 !== settings.pos1 || w.pos2 !== settings.pos2 || w.pos3 !== settings.pos3 || w.posRest !== settings.posRest);
</script>

<div class="layout">
  <main>
    <div class="kicker">{settings.raid} · {ix.activeChars.length} raiders</div>
    <h1 style="margin:4px 0 16px">Fairness</h1>
    <div class="tiles">
      <div class="panel"><div class="kicker">Roster average</div><div class="num big" style="color:var(--gold)">{report.average.toFixed(2)}</div></div>
      <div class="panel"><div class="kicker">Well ahead (over {settings.aheadAt}× avg)</div><div class="num big" style="color:var(--warn)">{report.ahead.length}</div></div>
      <div class="panel"><div class="kicker">Well behind (under {settings.behindAt}× avg)</div><div class="num big" style="color:var(--todo)">{report.behind.length}</div></div>
    </div>
    <div class="tablebox">
      <table class="t">
        <thead><tr>
          <th scope="col" style="width:20%">Raider</th><th scope="col" style="width:36%">Score vs average</th>
          <th scope="col" style="width:8%">#1</th><th scope="col" style="width:8%">#2</th><th scope="col" style="width:10%">Top 3</th>
          <th scope="col" style="width:8%">Wants</th><th scope="col" style="width:10%">Received</th>
        </tr></thead>
        <tbody>
          {#each report.raiders as r (r.name)}
            <tr class="clickable" class:selected={selected === r.name} onclick={() => (selected = r.name)}>
              <th scope="row"><button class={`linklike cls-${ix.char(r.name)?.class ?? ''}`} onclick={() => (selected = r.name)}>{r.name}</button></th>
              <td><div class="scorecell">
                <div class="bar"><span style={`width:${(r.score / max) * 100}%;background:${tone(r.name)}`}></span><i class="avg" style={`left:${(report.average / max) * 100}%`}></i></div>
                <span class="num" style={`color:${tone(r.name)}`}>{r.score.toFixed(2)}</span>
              </div></td>
              <td class="num">{r.firsts}</td><td class="num">{r.seconds}</td><td class="num">{r.top3}</td><td class="num">{r.wants}</td><td class="num">{r.received}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="muted" style="font-size:13px">The light tick on each bar is the roster average.</p>
  </main>

  <aside>
    {#if sel}
      <section class="panel">
        <div class="kicker">Selected{ahead.has(sel.name) ? ' · ahead' : behind.has(sel.name) ? ' · behind' : ''}</div>
        <h2 class={`cls-${ix.char(sel.name)?.class ?? ''}`} style="font-size:22px;margin:4px 0 12px">{sel.name}</h2>
        <p class="muted" style="font-size:14px">Wants {sel.wants} contested items · on {sel.positions.length} loot orders · received {sel.received}.</p>
        <ul class="positions">
          {#each [...sel.positions].sort((a, b) => b.value - a.value) as p (p.itemId)}
            <li>
              <button class="linklike item-name" onclick={() => { store.selectedItem = p.itemId; location.hash = '#/items'; }}>{ix.item(p.itemId)?.name}</button>
              <span class="muted">#{p.position}{p.tieSize > 1 ? ' tied' : ''} · <span class="num">{p.value.toFixed(2)}</span></span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    <section class="panel" style="margin-top:16px">
      <h3 style="margin-bottom:10px">Position weights <span class="muted" style="font-weight:500">· tunable</span></h3>
      <div class="weights">
        <label>#1<input type="number" step="0.05" min="0" bind:value={w.pos1} disabled={!store.me.officer}></label>
        <label>#2<input type="number" step="0.05" min="0" bind:value={w.pos2} disabled={!store.me.officer}></label>
        <label>#3<input type="number" step="0.05" min="0" bind:value={w.pos3} disabled={!store.me.officer}></label>
        <label>#4+<input type="number" step="0.05" min="0" bind:value={w.posRest} disabled={!store.me.officer}></label>
      </div>
      {#if store.me.officer && weightsDirty}<button class="btn" style="margin-top:10px" onclick={() => store.saveSettings(w)}>Save weights</button>{/if}
    </section>
  </aside>
</div>

<style>
  .tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
  .big { font-size: 26px; margin-top: 4px; }
  .tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
  .scorecell { display: flex; align-items: center; gap: 8px; }
  .scorecell .bar { height: 8px; } .scorecell .bar > span { height: 8px; }
  .avg { position: absolute; top: -4px; width: 2px; height: 16px; background: var(--ink); }
  .linklike { background: none; border: 0; padding: 0; font: inherit; font-weight: 600; cursor: pointer; text-align: left; }
  .positions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .positions li { display: flex; gap: 8px; justify-content: space-between; }
  .weights { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .weights label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
  .weights input { width: 100%; font-family: var(--font-num); }
  @media (max-width: 640px) { .tiles { grid-template-columns: 1fr; } }
</style>
```

Modify `src/web/App.svelte`: add `import Fairness from './screens/Fairness.svelte';` and add `{:else if tab === 'fairness'}<Fairness />` after the Items branch.

- [ ] **Step 2: Verify** `npm run build && npm run typecheck` → success. With seeded data and a few saved orders: the average tick sits at the right place, a raider on several #1 spots shows amber, clicking a position jumps to that item, and changing #2 to 0.6 and saving changes the scores.

- [ ] **Step 3: Commit**
```bash
git add -A && git commit -m "feat(web): fairness screen with tunable position weights"
```

---

### Task 18: Roster and Settings screens

**Goal:** Roster editing (sim profile, active flag, scoring warnings) and a Settings form for every tunable.

**Files:**
- Create: `src/web/screens/Roster.svelte`, `src/web/screens/Settings.svelte`
- Modify: `src/web/App.svelte` (render both)

**Acceptance Criteria:**
- [ ] Roster lists every character (active first), class-coloured, with TMB spec, a sim-profile select (the 21 Lyporp slugs plus "None") and an active checkbox; officers' changes save immediately
- [ ] Raiders with no sim profile and no wishlist entries show "Can't be scored"; raiders with no sim profile but a wishlist show "Wishlist only"
- [ ] Settings shows every field of `Settings` grouped (Raid, Demand, Contested, Fairness) with its default as a hint; Save sends only changed fields; "Reset to defaults" fills the form with `DEFAULT_SETTINGS`

**Verify:** `npm run build && npm run typecheck` → success; then change a raider's sim profile and a threshold by hand and see the Items scores change

**Steps:**

- [ ] **Step 1: Roster**

`src/web/screens/Roster.svelte`:
```svelte
<script lang="ts">
  import { nameKey } from '../../core/names';
  import { SIM_PROFILES } from '../../core/specMap';
  import { store } from '../lib/store.svelte';

  const snap = $derived(store.snapshot!);
  const wishers = $derived(new Set(snap.wishlist.map((w) => nameKey(w.character))));
  const chars = $derived([...snap.characters].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)));
  const officer = $derived(store.me.officer);
</script>

<div class="layout"><main>
  <div class="kicker">{snap.characters.filter((c) => c.active).length} active raiders</div>
  <h1 style="margin:4px 0 16px">Roster</h1>
  <div class="tablebox">
    <table class="t">
      <thead><tr>
        <th scope="col" style="width:22%">Raider</th><th scope="col" style="width:14%">Class</th><th scope="col" style="width:16%">TMB spec</th>
        <th scope="col" style="width:26%">Sim profile</th><th scope="col" style="width:8%">Active</th><th scope="col" style="width:14%">Scoring</th>
      </tr></thead>
      <tbody>
        {#each chars as c (c.name)}
          <tr style={c.active ? '' : 'opacity:.6'}>
            <th scope="row" class={`cls-${c.class}`} style="font-weight:600">{c.name}</th>
            <td>{c.class}</td>
            <td class="muted">{c.tmbSpec ?? '—'}</td>
            <td>
              <select aria-label={`Sim profile for ${c.name}`} disabled={!officer} value={c.simProfile ?? ''}
                onchange={(e) => store.saveCharacter(c.name, { simProfile: (e.currentTarget as HTMLSelectElement).value || null })}>
                <option value="">None (healer / not simmed)</option>
                {#each SIM_PROFILES as p}<option value={p}>{p}</option>{/each}
              </select>
            </td>
            <td><input type="checkbox" aria-label={`${c.name} active`} checked={c.active} disabled={!officer}
              onchange={(e) => store.saveCharacter(c.name, { active: (e.currentTarget as HTMLInputElement).checked })}></td>
            <td>
              {#if !c.simProfile && !wishers.has(nameKey(c.name))}<span class="tag warn">Can't be scored</span>
              {:else if !c.simProfile}<span class="tag todo">Wishlist only</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if snap.characters.length === 0}<p class="muted">No raiders yet. Import TMB's characters-with-items JSON on the Imports tab.</p>{/if}
</main></div>

<style>.tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }</style>
```

- [ ] **Step 2: Settings**

`src/web/screens/Settings.svelte`:
```svelte
<script lang="ts">
  import { DEFAULT_SETTINGS } from '../../core/settings';
  import type { Settings } from '../../core/types';
  import { store } from '../lib/store.svelte';

  type Key = keyof Settings;
  const GROUPS: { title: string; fields: [Key, string][] }[] = [
    { title: 'Raid', fields: [['raid', 'Raid (as named in the TMB loot table)'], ['raidGroupName', 'TMB raid group to import']] },
    { title: 'Demand', fields: [['simNeed', 'Sim: Need'], ['simIfFree', 'Sim: If free'], ['wlTop', 'Wishlist rank 1-3'], ['wlMid', 'Wishlist rank 4-10'], ['wlLow', 'Wishlist rank 11+'], ['wlOffspec', 'Wishlist off-spec']] },
    { title: 'Contested', fields: [['contestedAt', 'Suggest contested at or above'], ['uncontestedAt', 'Suggest not contested at or below']] },
    { title: 'Fairness', fields: [['weightCap', 'Contention weight cap'], ['weightFloor', 'Contention weight floor'], ['pos1', 'Position #1'], ['pos2', 'Position #2'], ['pos3', 'Position #3'], ['posRest', 'Position #4 and lower'], ['aheadAt', 'Well ahead above (× average)'], ['behindAt', 'Well behind below (× average)']] },
  ];

  const current = $derived(store.snapshot!.settings);
  let form = $state<Settings>({ ...DEFAULT_SETTINGS });
  $effect(() => { form = { ...current }; });
  const changed = $derived(Object.fromEntries((Object.keys(form) as Key[]).filter((k) => form[k] !== current[k]).map((k) => [k, form[k]])) as Partial<Settings>);
  const officer = $derived(store.me.officer);
</script>

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Settings</h1>
  {#each GROUPS as g}
    <section class="panel" style="margin-bottom:16px">
      <h2 style="margin-bottom:12px">{g.title}</h2>
      <div class="grid">
        {#each g.fields as [key, label]}
          <label>{label}
            {#if typeof DEFAULT_SETTINGS[key] === 'number'}
              <input type="number" step="0.05" bind:value={form[key] as number} disabled={!officer}>
            {:else}
              <input type="text" bind:value={form[key] as string} disabled={!officer}>
            {/if}
            <span class="muted hint">Default: {DEFAULT_SETTINGS[key] || '(none)'}</span>
          </label>
        {/each}
      </div>
    </section>
  {/each}
  {#if officer}
    <div style="display:flex;gap:8px">
      <button class="btn" disabled={Object.keys(changed).length === 0} onclick={() => store.saveSettings(changed)}>Save settings</button>
      <button class="btn ghost" onclick={() => (form = { ...DEFAULT_SETTINGS })}>Reset to defaults</button>
    </div>
  {/if}
</main></div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ink-2); }
  .hint { font-size: 12px; }
</style>
```
If svelte-check rejects `bind:value={form[key] as number}`, bind through a small helper instead: `value={form[key]}` plus `oninput={(e) => (form = { ...form, [key]: Number(e.currentTarget.value) })}` (and the string equivalent).

Modify `src/web/App.svelte`: import both and add `{:else if tab === 'roster'}<Roster />` and `{:else if tab === 'settings'}<Settings />`.

- [ ] **Step 3: Verify** build and typecheck; by hand: switching a raider from `warrior-fury` to `warrior-fury-2h` changes demand on two-handers; setting "Suggest contested at or above" to 2 grows the Contested chip count.

- [ ] **Step 4: Commit**
```bash
git add -A && git commit -m "feat(web): roster and settings screens"
```

---

### Task 19: Imports and Exports screens

**Goal:** Upload/preview/apply for each import, manual item entry, and the export screen (Gargul text with copy, CSV downloads, TMB checklist with ticks).

**Files:**
- Create: `src/web/screens/Imports.svelte`, `src/web/screens/Exports.svelte`
- Modify: `src/web/App.svelte` (render both; remove `Placeholder` import and file once every tab has a screen: delete `src/web/screens/Placeholder.svelte`)

**Acceptance Criteria:**
- [ ] Each import card (TMB loot CSV, TMB characters JSON, Lyporp sims via "Fetch from the loot-sims site" or a JSON file) runs Preview first and shows the summary lines and any row errors; Apply is enabled only after a preview of the same input; errors from the server show in the card
- [ ] The characters card reminds the officer which raid group is configured, and warns if it is empty
- [ ] "Add or fix an item" saves item id, name, boss, slot and armor as a hand-edited item
- [ ] Exports shows the Gargul text in a read-only textarea with a Copy button, links to `items.csv` and `priority.csv`, and the TMB checklist grouped by item with a checkbox per step (officers can tick; ticks persist)

**Verify:** `npm run build && npm run typecheck` → success; then run all four imports from the UI against the dev server and paste the Gargul text into Gargul's TMB importer in game (or check its first line matches `^[0-9]+,`)

**Steps:**

- [ ] **Step 1: Imports**

`src/web/screens/Imports.svelte`:
```svelte
<script lang="ts">
  import { api, type ImportKind, type ImportResult } from '../lib/api';
  import { store } from '../lib/store.svelte';

  type Card = { kind: ImportKind; text: string; filename: string; preview: ImportResult | null; error: string | null; busy: boolean };
  const blank = (kind: ImportKind): Card => ({ kind, text: '', filename: '', preview: null, error: null, busy: false });
  let cards = $state<Record<string, Card>>({ loot: blank('loot-csv'), chars: blank('tmb-characters'), sims: blank('lyporp-fetch') });
  const officer = $derived(store.me.officer);
  const group = $derived(store.snapshot!.settings.raidGroupName);

  async function pick(key: string, kind: ImportKind, e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    cards[key] = { ...blank(kind), text: await f.text(), filename: f.name };
    await preview(key);
  }
  async function preview(key: string) {
    const c = cards[key]!;
    c.busy = true; c.error = null; c.preview = null;
    try { c.preview = await api.importPreview(c.kind, c.text, c.filename); } catch (e) { c.error = (e as Error).message; }
    c.busy = false;
  }
  async function apply(key: string) {
    const c = cards[key]!;
    c.busy = true; c.error = null;
    try {
      const r = await api.importApply(c.kind, c.text, c.filename);
      store.say(`Imported: ${r.summary[0]}`);
      cards[key] = blank(c.kind);
      await store.load();
    } catch (e) { c.error = (e as Error).message; c.busy = false; }
  }
  async function fetchSims() { cards.sims = { ...blank('lyporp-fetch') }; await preview('sims'); }

  let item = $state({ itemId: '', name: '', boss: '', slot: '', armorType: '' });
  async function saveItem(e: SubmitEvent) {
    e.preventDefault();
    try {
      await api.saveItem({ itemId: Number(item.itemId), name: item.name, boss: item.boss, raid: store.snapshot!.settings.raid, slot: item.slot || null, armorType: item.armorType || null });
      store.say(`Saved ${item.name}`);
      item = { itemId: '', name: '', boss: '', slot: '', armorType: '' };
      await store.load();
    } catch (err) { store.say((err as Error).message); }
  }
</script>

{#snippet result(key: string)}
  {@const c = cards[key]!}
  {#if c.busy}<p class="muted">Working…</p>{/if}
  {#if c.error}<p class="tag warn">{c.error}</p>{/if}
  {#if c.preview}
    <ul class="summary">{#each c.preview.summary as line}<li>{line}</li>{/each}</ul>
    {#if c.preview.errors.length}<details><summary class="tag todo">{c.preview.errors.length} rows could not be read</summary><ul>{#each c.preview.errors as e}<li class="muted">{e}</li>{/each}</ul></details>{/if}
    <button class="btn" disabled={c.busy} onclick={() => apply(key)}>Apply</button>
  {/if}
{/snippet}

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Imports</h1>
  {#if !officer}<p class="muted">Sign in as an officer to import.</p>{:else}
  <div class="cards">
    <section class="panel">
      <h2>TMB loot table</h2>
      <p class="muted">Download from <a href="https://thatsmybis.com/loot/table/forever/csv" target="_blank" rel="noopener">thatsmybis.com/loot/table/forever/csv</a>. Hand-edited items are never overwritten.</p>
      <input type="file" accept=".csv,text/csv" onchange={(e) => pick('loot', 'loot-csv', e)}>
      {@render result('loot')}
    </section>
    <section class="panel">
      <h2>TMB characters, wishlists and loot</h2>
      <p class="muted">In TMB: Guild → Exports → "Giant JSON blob" (characters-with-items JSON). Importing group: <strong>{group || 'every group'}</strong>.</p>
      {#if !group}<p class="tag warn">Set the raid group name in Settings first, or every non-alt in the guild is imported.</p>{/if}
      <input type="file" accept=".json,application/json" onchange={(e) => pick('chars', 'tmb-characters', e)}>
      {@render result('chars')}
    </section>
    <section class="panel">
      <h2>Lyporp loot sims</h2>
      <p class="muted">Reads all 21 spec pages from the loot-sims site, or a JSON export if Lyporp provides one.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn ghost" onclick={fetchSims}>Fetch from the loot-sims site</button>
        <input type="file" accept=".json,application/json" onchange={(e) => pick('sims', 'lyporp-json', e)}>
      </div>
      {@render result('sims')}
    </section>
    <section class="panel">
      <h2>Add or fix an item</h2>
      <form class="itemform" onsubmit={saveItem}>
        <label>Item id<input required inputmode="numeric" pattern="[0-9]+" bind:value={item.itemId}></label>
        <label>Name<input required bind:value={item.name}></label>
        <label>Boss<input required bind:value={item.boss}></label>
        <label>Slot<input bind:value={item.slot} placeholder="e.g. Neck"></label>
        <label>Armor<input bind:value={item.armorType} placeholder="e.g. plate"></label>
        <button class="btn">Save item</button>
      </form>
    </section>
  </div>
  {/if}
</main></div>

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  .cards section { display: flex; flex-direction: column; gap: 10px; }
  .summary { margin: 0; padding-left: 18px; }
  .itemform { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; align-items: end; }
  .itemform label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
</style>
```

- [ ] **Step 2: Exports**

`src/web/screens/Exports.svelte`:
```svelte
<script lang="ts">
  import { onMount } from 'svelte';
  import type { ChecklistItem, ChecklistStep } from '../../core/export/tmbChecklist';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';

  let gargul = $state(''), checklist = $state<ChecklistItem[]>([]);
  async function refresh() { [gargul, checklist] = await Promise.all([api.gargul(), api.checklist()]); }
  onMount(refresh);
  $effect(() => { void store.snapshot; refresh(); });

  async function copy() { await navigator.clipboard.writeText(gargul); store.say('Copied. In game: /gl tmb, paste, Import.'); }
  async function tick(it: ChecklistItem, s: ChecklistStep, ticked: boolean) {
    await api.tick({ itemId: it.itemId, kind: s.kind, character: s.character, targetPosition: s.to, ticked });
    await refresh();
  }
  const describe = (s: ChecklistStep) =>
    s.kind === 'add' ? `Add ${s.character} at #${s.to}` : s.kind === 'move' ? `Move ${s.character} from #${s.from} to #${s.to}` : `Remove ${s.character} (was #${s.from})`;
  const remaining = $derived(checklist.reduce((n, i) => n + i.steps.filter((s) => !s.ticked).length, 0));
</script>

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Exports</h1>
  <section class="panel" style="margin-bottom:16px">
    <h2>Gargul</h2>
    <p class="muted">Contested items only, received raiders left out. In game: <code>/gl tmb</code>, paste, Import.</p>
    <textarea readonly rows="8" style="width:100%;font-family:var(--font-num)" aria-label="Gargul import text">{gargul}</textarea>
    <button class="btn" onclick={copy} disabled={!gargul}>Copy</button>
  </section>
  <section class="panel" style="margin-bottom:16px">
    <h2>Spreadsheet</h2>
    <p><a href={api.exportUrl('items.csv')}>items.csv</a> (every drop, contested TRUE/FALSE) · <a href={api.exportUrl('priority.csv')}>priority.csv</a> (loot orders)</p>
  </section>
  <section class="panel">
    <h2>TMB checklist <span class="muted" style="font-weight:500">· {remaining} steps left</span></h2>
    <p class="muted">Make these changes to the prios in TMB. The list clears after the next TMB characters import confirms them.</p>
    {#if checklist.length === 0}<p class="muted">TMB matches the loot orders.</p>{/if}
    {#each checklist as it (it.itemId)}
      <h3 class="item-name" style="margin:12px 0 6px">{it.name}</h3>
      <ul class="steps">
        {#each it.steps as s}
          <li><label><input type="checkbox" checked={s.ticked} disabled={!store.me.officer} onchange={(e) => tick(it, s, (e.currentTarget as HTMLInputElement).checked)}> <span class:done={s.ticked}>{describe(s)}</span></label></li>
        {/each}
      </ul>
    {/each}
  </section>
</main></div>

<style>
  .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .done { text-decoration: line-through; color: var(--ink-3); }
</style>
```
Before writing the Copy toast, open Gargul's in-game import window once (or read `Interface_TMB_Importer.lua` in papa-smurf/Gargul) and confirm the slash command; use the exact command it documents in both the toast and the panel text.

Modify `src/web/App.svelte`: import both, add `{:else if tab === 'imports'}<Imports />` and `{:else if tab === 'exports'}<Exports />`, then drop the `Placeholder` branch (every tab now has a screen) and delete `src/web/screens/Placeholder.svelte`.

- [ ] **Step 3: Verify**

`npm run build && npm run typecheck` → success. By hand on the dev server: import the three sources through the UI (preview first, then Apply), add a manual item, check the Exports page text begins with an item id and a comma, tick a checklist step and reload: it stays ticked. Run `npm test` → all suites pass.

- [ ] **Step 4: Commit**
```bash
git add -A && git commit -m "feat(web): imports and exports screens"
```

---

### Task 20: Deploy to Cloudflare (needs the user and Lyporp)

**Goal:** A running production Worker with its D1 database on Lyporp's route, signed in with his Discord login.

**Files:**
- Modify: `wrangler.jsonc` (real `database_id`, `routes`, `AUTH_MODE`)
- Create: `docs/DEPLOY.md`

**Acceptance Criteria:**
- [ ] `https://lyporp.com/cringe/loot-council/` serves the app; `/cringe/loot-council/api/me` returns `authMode: "lyporp"`
- [ ] An officer signed in on Lyporp's site sees "Signed in as <name> · Officer"; a signed-out visitor sees read-only pages
- [ ] Fallback documented and tested once: with `AUTH_MODE=passphrase` and secrets set, passphrase sign-in works

**Verify:** `curl -s https://lyporp.com/cringe/loot-council/api/me` → JSON with `"authMode":"lyporp"`; then the signed-in check in a browser

**Steps:**

- [ ] **Step 1: Ask before acting.** Deploying publishes the app and needs the user's Cloudflare account plus Lyporp's agreement to the route. Stop and ask the user to confirm: (a) which Cloudflare account to deploy to, (b) that Lyporp agreed to the `lyporp.com/cringe/loot-council*` route on his zone (the route must be added from an account with access to that zone), (c) that `/cringe/api/me` returns `{ user: { display, officer }, login_ready }` for a signed-in officer (check in the browser's network tab on his site). If (b) is not possible, deploy to `loot-council.<account>.workers.dev` with `BASE_PATH` `/cringe/loot-council` and `AUTH_MODE` `passphrase` and tell the user that his sign-in cannot be shared from another domain.

- [ ] **Step 2: Create the database and configure**
```bash
npx wrangler login
npx wrangler d1 create loot-council          # copy the database_id into wrangler.jsonc
npx wrangler d1 migrations apply loot-council --remote
```
In `wrangler.jsonc`: set `database_id`, uncomment `routes`, set `"AUTH_MODE": "lyporp"`. For the passphrase fallback, secrets are set with `npx wrangler secret put OFFICER_PASSPHRASE` and `npx wrangler secret put SESSION_SECRET` (the user runs these; never put secrets in `wrangler.jsonc`).

- [ ] **Step 3: Deploy and check**
```bash
npm test && npm run build && npx wrangler deploy
curl -s https://lyporp.com/cringe/loot-council/api/me
```
Then in a browser: signed out → read-only; signed in on Lyporp's site as an officer → officer header. If `/me` reports "Sign-in check failed", check that a Worker subrequest to `https://lyporp.com/cringe/api/me` reaches his origin (`npx wrangler tail` while loading the page).

- [ ] **Step 4: Write `docs/DEPLOY.md`** with the commands above, the three auth modes and the env vars each needs (`LYPORP_ME_URL`; `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`; `OFFICER_PASSPHRASE` + `SESSION_SECRET` secrets), and how to switch modes.

- [ ] **Step 5: Commit**
```bash
git add -A && git commit -m "chore: production deploy config and deploy notes"
```

---

### Task 21: First real-data run with the officers (needs the user)

**Goal:** Import the guild's real TMB export and the live sims, confirm the parsers and the default weights hold up, and record what to tune.

**Files:**
- Modify (only if the real export differs): `src/core/parse/tmbCharacters.ts`, `tests/fixtures/tmb-characters.json`, `tests/core/tmbCharacters.test.ts`
- Create: `docs/first-run-notes.md`

**Acceptance Criteria:**
- [ ] The real characters-with-items export imports with zero row errors and the expected raiders (22-24) and wishlists
- [ ] Any field-name mismatch found is fixed with a test using an anonymized excerpt of the real export
- [ ] `docs/first-run-notes.md` records the counts per import, any parser fixes, and the officers' feedback on the contested thresholds and position curve

**Verify:** `npm test` → all pass after any parser fix; the import previews show zero row errors

**Steps:**

- [ ] **Step 1:** Ask the user to download the guild's characters-with-items JSON from TMB and set the raid group name in Settings. Preview the import. If it shows row errors or zero wishlists, compare the real JSON's field names with `tests/fixtures/tmb-characters.json`, fix the parser, and add a test with an anonymized excerpt (replace character names with A, B, C).
- [ ] **Step 2:** Run "Fetch from the loot-sims site" and confirm 21 specs import, or note which pages failed.
- [ ] **Step 3:** With the officers, walk a few bosses, set some orders, and record in `docs/first-run-notes.md` whether the contested suggestions and fairness numbers felt right, plus any weights changed in Settings.
- [ ] **Step 4: Commit**
```bash
git add -A && git commit -m "docs: first real-data run notes"
```
