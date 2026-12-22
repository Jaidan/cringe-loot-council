# Loot Orders on Every Item Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers-extended-cc:subagent-driven-development (if subagents available) or superpowers-extended-cc:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the contested flag, give every item a loot order, and score fairness by rivals with each gear slot counted once, across Hyjal Summit and Onyxia's Lair.

**Architecture:** All rules live in `src/core` (pure functions shared by the Worker and the Svelte app). A new `slots.ts` picks the wearable set; `fairness.ts` feeds it planned and received items. No database migration: `decisions.contested` stays as an unused column.

**Tech Stack:** TypeScript, Hono on Cloudflare Workers, D1, Svelte 5 (runes), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-orders-on-every-item-design.md`

**Checks used throughout** (independent, so run them side by side): `npm run test:core`, `npm run test:worker`, `npm run typecheck`. All three pass on the starting commit. Run from the worktree root. Do not add attribution lines to commits.

---

### Task 1: Settings: raid list and demand names

**Goal:** Settings hold a list of raids and use `demandHigh`/`demandLow`, with previously saved values carried over.

**Files:**
- Modify: `src/core/types.ts`, `src/core/settings.ts`, `src/core/index.ts`, `src/core/score.ts`, `src/core/fairness.ts`, `src/worker/routes/edits.ts`
- Modify: `src/web/screens/Settings.svelte`, `Items.svelte`, `Fairness.svelte`, `Imports.svelte`
- Test: create `tests/core/settings.test.ts`; modify `tests/worker/api.test.ts`, `tests/core/index.test.ts` if it uses `raid`

**Acceptance Criteria:**
- [ ] A saved `{raid, contestedAt, uncontestedAt}` loads as `raids: [raid]`, `demandHigh`, `demandLow`
- [ ] Defaults cover Hyjal Summit and Onyxia's Lair; Barrow Deeps is out
- [ ] The Worker rejects an empty or malformed `raids`, and the old key names

**Verify:** `npx vitest run --config vitest.config.ts tests/core/settings.test.ts` → pass, then all three checks

**Steps:**

- [ ] **Step 1: Write the test** `tests/core/settings.test.ts`

```ts
import { expect, test } from 'vitest';
import { buildIndex, inRaid } from '../../src/core/index';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/core/settings';
import { item, snap } from './helpers';

test('old saved names carry over', () => {
  expect(mergeSettings({ raid: 'Hyjal Summit', contestedAt: 4, uncontestedAt: 1 })).toMatchObject({ raids: ['Hyjal Summit'], demandHigh: 4, demandLow: 1 });
  expect(mergeSettings({ raid: 'Old', raids: ['New'], contestedAt: 4, demandHigh: 5 })).toMatchObject({ raids: ['New'], demandHigh: 5 });
});
test('bad raid lists fall back to the default, which is never shared', () => {
  for (const raids of [[], [''], [3], 'x']) expect(mergeSettings({ raids }).raids).toEqual(DEFAULT_SETTINGS.raids);
  expect(mergeSettings(null).raids).not.toBe(DEFAULT_SETTINGS.raids);
});
test('raid scope covers every listed raid only', () => {
  const ix = buildIndex(snap({ items: [item(1), item(2, 'Cloak', { raid: "Onyxia's Lair" }), item(3, 'Pendant', { raid: 'Barrow Deeps' })] }));
  expect([1, 2, 3, 4].map((id) => inRaid(ix, ix.item(id)))).toEqual([true, true, false, false]);
});
```

- [ ] **Step 2: Run it.** Expected: FAIL.

- [ ] **Step 3: Core.** In `types.ts` `Settings`: `raid: string` → `raids: string[]`; `contestedAt: number; uncontestedAt: number;` → `demandHigh: number; demandLow: number;`. Leave `weightCap` until Task 3.

In `index.ts`:

```ts
/** Items from raids outside settings.raids stay in the snapshot but are out of scope. */
export function inRaid(ix: Index, item: Item | undefined): item is Item {
  return !!item && ix.snapshot.settings.raids.includes(item.raid);
}
```

`settings.ts` in full (keep `weightCap: 2.0,` before `weightFloor` and leave out `perRival` until Task 3):

```ts
import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  raids: ['Hyjal Summit', "Onyxia's Lair"],
  raidGroupName: '',
  simNeed: 1.0, simIfFree: 0.5,
  wlTop: 1.0, wlMid: 0.75, wlLow: 0.5, wlOffspec: 0.25,
  demandHigh: 3.0, demandLow: 1.5,
  perRival: 0.5, weightFloor: 0.1,
  pos1: 1.0, pos2: 0.5, pos3: 0.25, posRest: 0.10,
  aheadAt: 1.5, behindAt: 0.5,
};

/** Settings saved before 2026-12-21 use these names. */
const RENAMED: Partial<Record<keyof Settings, string>> = { demandHigh: 'contestedAt', demandLow: 'uncontestedAt' };

export const isRaidList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every((r) => typeof r === 'string' && r.trim() !== '');

export function mergeSettings(partial: Partial<Record<string, unknown>> | null | undefined): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, raids: [...DEFAULT_SETTINGS.raids] };
  if (!partial) return out;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (key === 'raids') {
      const v = partial.raids ?? (partial.raid === undefined ? undefined : [partial.raid]);
      if (isRaidList(v)) out.raids = [...v];
      continue;
    }
    const v = partial[key] ?? partial[RENAMED[key] ?? key];
    if (typeof DEFAULT_SETTINGS[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) (out as any)[key] = v;
    if (typeof DEFAULT_SETTINGS[key] === 'string' && typeof v === 'string') (out as any)[key] = v;
  }
  return out;
}
```

In `score.ts` (`suggestion`) and `fairness.ts` (`contentionWeight`), rename `s.contestedAt` → `s.demandHigh` and `s.uncontestedAt` → `s.demandLow`. Both uses go away in Tasks 3 and 4.

- [ ] **Step 4: Worker validation.** In `edits.ts` import `isRaidList` and, in the settings loop straight after the unknown-key check, add:

```ts
    if (k === 'raids') {
      if (!isRaidList(v)) throw new BadRequest('raids must be a list with at least one raid');
      continue;
    }
```

Change `k === 'contestedAt'` to `k === 'demandHigh'`. In `api.test.ts`, "reject zero/negative": use `demandHigh` for `contestedAt` in the list and the final assertion. In "wrong types and unknown keys", replace `{ raid: 5 }` with `{ raid: 'Hyjal Summit' }, { contestedAt: 3 }, { raids: [] }, { raids: [''] }, { raids: 'Hyjal Summit' }`.

- [ ] **Step 5: Screens.**

`Items.svelte`: filter with `inRaid(ix, i)` (import from `../../core/index`); heading `{settings.raids.join(' + ')}`; `settings.contestedAt`/`uncontestedAt` → `demandHigh`/`demandLow` in `barColor` and `barWidth`. `Fairness.svelte`: heading `{settings.raids.join(' + ')} · {ix.activeChars.length} raiders`.

`Settings.svelte`: drop the `raid` field from the Raid group; rename the Contested group to `{ title: 'Demand bar', fields: [['demandHigh', 'High demand at or above'], ['demandLow', 'Low demand at or below']] }`; `MIN_OF` key `contestedAt` → `demandHigh`, and the same in the comment above it. Then:

```ts
  const raidOptions = $derived([...new Set([...store.snapshot!.items.map((i) => i.raid), ...current.raids, ...DEFAULT_SETTINGS.raids, ...form.raids])].sort());
  const toggleRaid = (r: string) => (form.raids = form.raids.includes(r) ? form.raids.filter((x) => x !== r) : [...form.raids, r].sort());
```

`changed` must compare lists by content: filter with `JSON.stringify(form[k]) !== JSON.stringify(current[k])`. Reset with `form = { ...DEFAULT_SETTINGS, raids: [...DEFAULT_SETTINGS.raids] }`. Disable Save when `form.raids.length === 0`. In the Raid section, before the grid:

```svelte
{#if g.title === 'Raid'}
  <fieldset class="raids">
    <legend>Raids that count</legend>
    {#each raidOptions as r (r)}
      <label class="check"><input type="checkbox" checked={form.raids.includes(r)} disabled={!officer} onchange={() => toggleRaid(r)}> {r}</label>
    {/each}
    {#if form.raids.length === 0}<span class="tag warn" role="alert">Tick at least one raid</span>{/if}
  </fieldset>
{/if}
```

```css
  .raids { border: 0; padding: 0; margin: 0 0 12px; display: flex; flex-wrap: wrap; gap: 14px; align-items: center; font-size: 13px; color: var(--ink-2); }
  .check { flex-direction: row; align-items: center; }
```

`Imports.svelte`: replace the `itemRaid` state and its uses, so a new item gets a chosen raid:

```ts
  const raids = $derived(store.snapshot!.settings.raids);
  let itemRaid = $state(store.snapshot!.settings.raids[0]!);
  const raidOptions = $derived([...new Set([...raids, itemRaid])]);
```

`prefillItem`: `if (found) { itemRaid = found.raid; item = {…as now…}; }`. `saveItem`: send `raid: itemRaid`; after saving set `itemRaid = raids[0]!`. Add to the form after Boss:

```svelte
<label>Raid<select bind:value={itemRaid}>{#each raidOptions as r}<option value={r}>{r}</option>{/each}</select></label>
```

- [ ] **Step 6: Run all three checks and commit**

```bash
git add src tests && git commit -m "feat: count several raids, rename demand thresholds"
```

---

### Task 2: Slot rule and token slots

**Goal:** A pure function that picks which of a raider's items count, and slots on tier tokens.

**Files:**
- Create: `src/core/slots.ts`, `tests/core/slots.test.ts`
- Modify: `src/core/imports.ts` (`planSims`), `tests/core/imports.test.ts`

**Acceptance Criteria:**
- [ ] A two-hander and a one-hand set never both count
- [ ] Two rings and trinkets count, one of everything else; items with no slot always count
- [ ] Received items are never worth less than their sum in a slot
- [ ] A token with no slot takes its piece's slot, even when it was mapped by an earlier import; hand-edited tokens are untouched

**Verify:** `npx vitest run --config vitest.config.ts tests/core/slots.test.ts tests/core/imports.test.ts` → pass

**Steps:**

- [ ] **Step 1: Write `tests/core/slots.test.ts`**

```ts
import { describe, expect, test } from 'vitest';
import { countedEntries, hasSlot, type SlotEntry } from '../../src/core/slots';

let id = 0;
const e = (slot: string | null, value: number, extra: Partial<SlotEntry> = {}): SlotEntry => ({ itemId: ++id, slot, value, received: false, position: 1, ...extra });
const counted = (...entries: SlotEntry[]) => { const c = countedEntries(entries); return entries.map((x) => c.has(x)); };

describe('weapons', () => {
  test('a two-hander or a one-hand set, never both', () => {
    expect(counted(e('Two-hand staff', 1), e('Main-hand sword', 0.7), e('Off-hand held', 0.2))).toEqual([true, false, false]);
    expect(counted(e('Two-hand staff', 1), e('Main-hand sword', 0.7), e('Off-hand held', 0.5))).toEqual([false, true, true]);
  });
  test('only the best two-hander', () => expect(counted(e('Two-hand staff', 0.5), e('Two-hand axe', 0.25))).toEqual([true, false]));
  test('two one-handers fill both hands, a third does not count', () => {
    expect(counted(e('One-hand sword', 3), e('One-hand axe', 2), e('One-hand mace', 1))).toEqual([true, true, false]);
  });
  test('two main-hand-only items cannot be worn together', () => expect(counted(e('Main-hand dagger', 2), e('Main-hand sword', 1))).toEqual([true, false]));
  test('one-hand pairs with main-hand or off-hand', () => {
    expect(counted(e('One-hand sword', 1), e('Main-hand sword', 1))).toEqual([true, true]);
    expect(counted(e('One-hand sword', 1), e('Off-hand shield', 1))).toEqual([true, true]);
  });
});

describe('other slots', () => {
  test('best two rings and trinkets', () => {
    expect(counted(e('Finger', 1), e('Finger', 3), e('Finger', 2))).toEqual([false, true, true]);
    expect(counted(e('Trinket', 1), e('Trinket', 1), e('Trinket', 0.5))).toEqual([true, true, false]);
  });
  test('best one elsewhere, matched loosely', () => {
    expect(counted(e('Neck', 1), e(' neck ', 0.5), e('Back', 0.5))).toEqual([true, false, true]);
    expect(counted(e('two hand Staff', 1), e('Two-hand staff', 0.5))).toEqual([true, false]);
  });
  test('items with no slot always count', () => {
    expect(counted(e(null, 1), e('', 0.5), e(null, 0.1))).toEqual([true, true, true]);
    expect([hasSlot(null), hasSlot(' '), hasSlot('Neck')]).toEqual([false, false, true]);
  });
});

describe('received items', () => {
  const got = { received: true, position: 0 };
  test('a better planned item replaces it, a worse one adds nothing', () => {
    expect(counted(e('Neck', 0.5, got), e('Neck', 2))).toEqual([false, true]);
    expect(counted(e('Neck', 0.5, got), e('Neck', 0.25))).toEqual([true, false]);
  });
  test('never less than what was received in the slot', () => {
    expect(counted(e('Neck', 0.5, got), e('Neck', 0.6, got), e('Neck', 1))).toEqual([true, true, false]);
  });
  test('received wins a tie, then more items, then position', () => {
    expect(counted(e('Neck', 1), e('Neck', 1, got))).toEqual([false, true]);
    expect(counted(e('Two-hand staff', 0.5), e('Main-hand sword', 0.5), e('Off-hand held', 0))).toEqual([false, true, true]);
    expect(counted(e('Neck', 1, { position: 2 }), e('Neck', 1))).toEqual([false, true]);
  });
});
```

- [ ] **Step 2: Run it.** Expected: FAIL, module not found.

- [ ] **Step 3: Create `src/core/slots.ts`**

```ts
/** One item competing for a gear slot: a planned loot-order position, or an item already received (position 0). */
export interface SlotEntry { itemId: number; slot: string | null; value: number; received: boolean; position: number }

type Hand = 'two' | 'one' | 'main' | 'off';
const EPS = 1e-9;
const TWO_PER_RAIDER = new Set(['finger', 'trinket']);

const norm = (slot: string | null) => (slot ?? '').toLowerCase().replace(/[\s-]+/g, '');
export const hasSlot = (slot: string | null) => norm(slot) !== '';

function hand(key: string): Hand | null {
  return key.startsWith('twohand') ? 'two' : key.startsWith('onehand') ? 'one' : key.startsWith('mainhand') ? 'main' : key.startsWith('offhand') ? 'off' : null;
}

const sum = (set: SlotEntry[]) => set.reduce((t, e) => t + e.value, 0);
const receivedIn = (set: SlotEntry[]) => set.filter((e) => e.received).length;

/** Negative when `a` is the better set: value, then more received, then more items, then better position, then lower item id. */
function compareSets(a: SlotEntry[], b: SlotEntry[]): number {
  const dv = sum(b) - sum(a);
  if (Math.abs(dv) > EPS) return dv;
  return receivedIn(b) - receivedIn(a) || b.length - a.length ||
    Math.min(...a.map((e) => e.position)) - Math.min(...b.map((e) => e.position)) ||
    Math.min(...a.map((e) => e.itemId)) - Math.min(...b.map((e) => e.itemId));
}

function wearableSets(key: string, entries: SlotEntry[]): SlotEntry[][] {
  const sets = entries.map((e) => [e]);
  const weapon = hand(key) !== null;
  if (!weapon && !TWO_PER_RAIDER.has(key)) return sets;
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i]!, b = entries[j]!;
    if (a.itemId === b.itemId) continue;
    if (weapon) {
      const x = hand(norm(a.slot)), y = hand(norm(b.slot));
      if (x === 'two' || y === 'two' || (x === y && x !== 'one')) continue;
    }
    sets.push([a, b]);
  }
  return sets;
}

/** The entries that count toward fairness: per slot group the best wearable set, but never less than what was received there. */
export function countedEntries(entries: SlotEntry[]): Set<SlotEntry> {
  const groups = new Map<string, SlotEntry[]>();
  for (const e of entries) {
    const n = norm(e.slot);
    const key = n === '' ? `item:${e.itemId}` : hand(n) ? 'onehand' : n; // all weapons share one group
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out = new Set<SlotEntry>();
  for (const [key, group] of groups) {
    const best = wearableSets(key, group).sort(compareSets)[0]!;
    const received = group.filter((e) => e.received);
    for (const e of sum(received) > sum(best) + EPS ? received : best) out.add(e);
  }
  return out;
}
```

- [ ] **Step 4: Token slots.** In `imports.test.ts`, extend the `planSims` test: `expect(by[500]).toMatchObject({ tokenFor: [280903], slot: 'Shoulder' });`. Add:

```ts
  test('an already mapped token still gets its slot, a hand-edited one does not', () => {
    const info = (itemId: number, token: string) => ({ itemId, name: 'Piece', slot: 'Shoulder', armorType: 'plate', ilvl: 70, token, boss: null, raid: null });
    const plan = planSims(snap({ items: [item(500, 'Tok', { tokenFor: [11] }), item(501, 'Mine', { tokenFor: [12], isManual: true })] }), { results: [], itemInfo: [info(11, 'Tok'), info(12, 'Mine')], errors: [] });
    expect(plan.apply.itemUpdates.map((i) => [i.itemId, i.slot, i.tokenFor])).toEqual([[500, 'Shoulder', [11]]]);
  });
```

Run: expected FAIL. Then replace the token block in `planSims`:

```ts
      if (tok && !tok.isManual) {
        if (!(tok.tokenFor ?? []).includes(info.itemId)) {
          tok.tokenFor = [...(tok.tokenFor ?? []), info.itemId];
          changed.add(tok.itemId);
          tokens++;
        }
        if (tok.slot === null && info.slot) { tok.slot = info.slot; changed.add(tok.itemId); }
      }
```

- [ ] **Step 5: Run all three checks and commit**

```bash
git add src tests && git commit -m "feat(core): pick the wearable set per slot, give tier tokens a slot"
```

---

### Task 3: Fairness by rivals and slots

**Goal:** Fairness counts every saved order, weighted by rivals, with each slot counted once.

**Files:**
- Modify: `src/core/fairness.ts`, `src/core/imports.ts`, `src/core/types.ts`, `src/core/settings.ts`, `src/worker/routes/edits.ts`, `src/web/screens/Settings.svelte`
- Test: create `tests/core/firstPass.test.ts`, `tests/fixtures/first-pass.json`; modify `tests/core/fairness.test.ts`, `suggest.test.ts`, `imports.test.ts`, `tests/worker/api.test.ts`

**Acceptance Criteria:**
- [ ] Weights for 1, 2, 3 and 9 names are 0, 0.5, 1 and 4
- [ ] The first-pass replay gives average 5.45, Thirty Rack 1.59× (ahead), Erboda Everforge 0.48× (behind)
- [ ] `weightCap` is gone; `perRival` is editable and may not be negative

**Verify:** `npx vitest run --config vitest.config.ts tests/core/fairness.test.ts tests/core/firstPass.test.ts` → pass

**Steps:**

- [ ] **Step 1: Fixture.** `tests/fixtures/first-pass.json`:

```json
[
  {"itemId": 17067, "slot": "Off-hand held", "order": ["Thirty Rack"]},
  {"itemId": 17068, "slot": "One-hand", "order": ["Fuzzy Tooth", "Stark Chocolate", "Flula", "One Fshh"]},
  {"itemId": 228165, "slot": "Ranged / relic", "order": ["Cure Cure"]},
  {"itemId": 228166, "slot": "Two-hand", "order": ["Zandrolyn Meatslinger", "Thirty Rack"]},
  {"itemId": 266151, "slot": "Two-hand", "order": ["Ke Va"]},
  {"itemId": 278205, "slot": "Hands", "order": ["Fuzzy Tooth", "Cott"]},
  {"itemId": 278210, "slot": "Wrist", "order": ["Talc Vire", "Thirty Rack", "Zandrolyn Meatslinger"]},
  {"itemId": 278217, "slot": "Two-hand", "order": ["Aurless Rockbottom"]},
  {"itemId": 278218, "slot": "One-hand", "order": ["One Fshh", "Cure Cure"]},
  {"itemId": 278221, "slot": "Main-hand", "order": ["Thirty Rack", "Zandrolyn Meatslinger"]},
  {"itemId": 278226, "slot": "Ranged / relic", "order": ["Zandrolyn Meatslinger", "Thirty Rack", "Renard"]},
  {"itemId": 278228, "slot": "Two-hand", "order": ["Duzza Bear"]},
  {"itemId": 278229, "slot": "Two-hand", "order": ["Talc Vire", "Thirty Rack", "Zandrolyn Meatslinger"]},
  {"itemId": 278239, "slot": "Hands", "order": ["One Fshh"]},
  {"itemId": 278247, "slot": "Head", "order": ["Erboda Everforge", "Lill Debbie"]},
  {"itemId": 278260, "slot": "Ranged / relic", "order": ["Mennarch Mennarch"]},
  {"itemId": 278270, "slot": "Back", "order": ["Renard", "Talc Vire"]},
  {"itemId": 278271, "slot": "Neck", "order": ["Aurless Rockbottom"]},
  {"itemId": 278272, "slot": "Waist", "order": ["Skankles Stankles", "Ke Va", "Lill Debbie"]},
  {"itemId": 278277, "slot": "Hands", "order": ["Lyporp Jenkins"]},
  {"itemId": 278300, "slot": "Wrist", "order": ["Duzza Bear"]},
  {"itemId": 278303, "slot": "Waist", "order": ["Beatngu", "Rollo", "One Fshh", "Stark Chocolate", "Cure Cure"]},
  {"itemId": 278304, "slot": "Trinket", "order": ["Renard", "Talc Vire", "Zandrolyn Meatslinger", "Aurless Rockbottom"]},
  {"itemId": 278308, "slot": "Waist", "order": ["Flula", "Cott", "Aurless Rockbottom", "Fuzzy Tooth", "Mennarch Mennarch"]},
  {"itemId": 278311, "slot": "Finger", "order": ["Rollo", "Stark Chocolate", "Cure Cure", "One Fshh", "Aurless Rockbottom", "Beatngu"]},
  {"itemId": 278317, "slot": "Back", "order": ["Ke Va", "Lill Debbie"]},
  {"itemId": 278321, "slot": "Wrist", "order": ["Erboda Everforge"]},
  {"itemId": 278322, "slot": "Wrist", "order": ["Cure Cure", "One Fshh", "Stark Chocolate", "Rollo"]},
  {"itemId": 278323, "slot": "Neck", "order": ["Duzza Bear"]},
  {"itemId": 278389, "slot": "Legs", "order": ["Zandrolyn Meatslinger"]},
  {"itemId": 278392, "slot": "Waist", "order": ["Lill Debbie", "Erboda Everforge"]},
  {"itemId": 278395, "slot": "Finger", "order": ["Thirty Rack", "Zandrolyn Meatslinger", "Talc Vire", "Renard"]},
  {"itemId": 278407, "slot": "Hands", "order": ["Erboda Everforge"]},
  {"itemId": 278408, "slot": "Legs", "order": ["Lill Debbie"]},
  {"itemId": 278412, "slot": "Back", "order": ["One Fshh", "Stark Chocolate", "Beatngu"]},
  {"itemId": 278413, "slot": "Hands", "order": ["Talc Vire"]},
  {"itemId": 278414, "slot": "Legs", "order": ["Aurless Rockbottom"]},
  {"itemId": 278422, "slot": "Chest", "order": ["Lill Debbie"]},
  {"itemId": 278426, "slot": "Finger", "order": ["Beatngu", "Cure Cure"]},
  {"itemId": 278432, "slot": "Head", "order": ["Lyporp Jenkins"]},
  {"itemId": 278433, "slot": "Finger", "order": ["Flula", "Fuzzy Tooth", "Cott"]},
  {"itemId": 278436, "slot": "Legs", "order": ["Cott", "Fuzzy Tooth", "Flula"]},
  {"itemId": 278446, "slot": "Back", "order": ["Duzza Bear", "Beatngu"]},
  {"itemId": 278447, "slot": "One-hand", "order": ["One Fshh"]},
  {"itemId": 278453, "slot": "Neck", "order": ["Skankles Stankles"]},
  {"itemId": 278455, "slot": "Feet", "order": ["Skankles Stankles"]},
  {"itemId": 278459, "slot": "Feet", "order": ["Lyporp Jenkins"]},
  {"itemId": 278461, "slot": "One-hand", "order": ["Mennarch Mennarch"]},
  {"itemId": 278463, "slot": "Feet", "order": ["Thirty Rack", "Talc Vire"]},
  {"itemId": 278475, "slot": "Neck", "order": ["Beatngu", "Cure Cure"]},
  {"itemId": 278478, "slot": "Two-hand", "order": ["Rollo", "Cure Cure"]},
  {"itemId": 278481, "slot": "Shoulder", "order": ["Lill Debbie"]},
  {"itemId": 278486, "slot": "Legs", "order": ["Cure Cure", "One Fshh", "Stark Chocolate", "Lyporp Jenkins", "Beatngu"]},
  {"itemId": 278488, "slot": "Head", "order": ["Lyporp Jenkins", "Mennarch Mennarch", "Aurless Rockbottom", "Flula", "Duzza Bear", "Cure Cure", "One Fshh", "Stark Chocolate", "Fuzzy Tooth"]},
  {"itemId": 278495, "slot": "Neck", "order": ["Thirty Rack", "Talc Vire", "Renard"]},
  {"itemId": 278497, "slot": "Waist", "order": ["Duzza Bear"]},
  {"itemId": 278498, "slot": "Finger", "order": ["Ke Va", "Lill Debbie", "Skankles Stankles"]},
  {"itemId": 278499, "slot": "Wrist", "order": ["Flula", "Cott", "Fuzzy Tooth", "Aurless Rockbottom"]},
  {"itemId": 278500, "slot": "Chest", "order": ["Lyporp Jenkins"]},
  {"itemId": 278505, "slot": "Wrist", "order": ["Lill Debbie", "Ke Va"]},
  {"itemId": 278506, "slot": "Finger", "order": ["Duzza Bear"]},
  {"itemId": 278509, "slot": "Chest", "order": ["Cure Cure"]},
  {"itemId": 278520, "slot": "Legs", "order": ["Renard", "Zandrolyn Meatslinger"]},
  {"itemId": 278522, "slot": "Feet", "order": ["Ke Va", "Lill Debbie"]},
  {"itemId": 278537, "slot": "Hands", "order": ["Rollo", "Stark Chocolate"]},
  {"itemId": 278539, "slot": "Back", "order": ["Thirty Rack", "Aurless Rockbottom", "Zandrolyn Meatslinger"]},
  {"itemId": 278540, "slot": "Ranged / relic", "order": ["Beatngu"]},
  {"itemId": 278546, "slot": "Neck", "order": ["Zandrolyn Meatslinger", "Thirty Rack"]},
  {"itemId": 278549, "slot": "Wrist", "order": ["Beatngu", "Lyporp Jenkins"]},
  {"itemId": 278550, "slot": "Back", "order": ["Beatngu"]},
  {"itemId": 278551, "slot": "Main-hand", "order": ["Skankles Stankles", "Lill Debbie", "Erboda Everforge", "Ke Va"]},
  {"itemId": 279024, "slot": "Chest", "order": ["Duzza Bear", "Zandrolyn Meatslinger", "Ke Va", "Renard"]},
  {"itemId": 279025, "slot": "Chest", "order": ["Erboda Everforge", "Skankles Stankles", "Mennarch Mennarch"]},
  {"itemId": 279026, "slot": "Chest", "order": ["Beatngu", "Aurless Rockbottom", "Cure Cure", "Thirty Rack"]},
  {"itemId": 279028, "slot": "Shoulder", "order": ["Duzza Bear", "Ke Va", "Flula", "Zandrolyn Meatslinger", "Cott", "Renard", "Fuzzy Tooth"]},
  {"itemId": 279029, "slot": "Shoulder", "order": ["Mennarch Mennarch", "Skankles Stankles"]},
  {"itemId": 279030, "slot": "Shoulder", "order": ["Thirty Rack", "Aurless Rockbottom", "Stark Chocolate", "Rollo", "Cure Cure", "One Fshh"]},
  {"itemId": 279031, "slot": "Head", "order": ["Ke Va"]},
  {"itemId": 279033, "slot": "Head", "order": ["Thirty Rack", "Aurless Rockbottom"]},
  {"itemId": 279040, "slot": "Feet", "order": ["Duzza Bear", "Cott", "Zandrolyn Meatslinger", "Flula", "Renard", "Fuzzy Tooth"]},
  {"itemId": 279041, "slot": "Feet", "order": ["Lyporp Jenkins", "Mennarch Mennarch", "Erboda Everforge"]},
  {"itemId": 279042, "slot": "Feet", "order": ["Cure Cure", "Aurless Rockbottom", "Rollo", "One Fshh"]},
  {"itemId": 279047, "slot": "Wrist", "order": ["Zandrolyn Meatslinger"]},
  {"itemId": 279484, "slot": "Head", "order": ["Thirty Rack"]},
  {"itemId": 279518, "slot": "Finger", "order": ["Duzza Bear"]},
  {"itemId": 280205, "slot": "Back", "order": ["Lill Debbie", "Skankles Stankles", "Ke Va"]},
  {"itemId": 280207, "slot": "One-hand", "order": ["Beatngu"]},
  {"itemId": 280208, "slot": "Wrist", "order": ["Renard"]},
  {"itemId": 280212, "slot": "Finger", "order": ["Mennarch Mennarch", "Rollo", "One Fshh", "Stark Chocolate", "Lyporp Jenkins", "Beatngu"]},
  {"itemId": 280213, "slot": "Finger", "order": ["Skankles Stankles", "Erboda Everforge"]}
]
```

- [ ] **Step 2: Replay test** `tests/core/firstPass.test.ts`:

```ts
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
```

- [ ] **Step 3: Update `fairness.test.ts`.** Import `awardWeight` too. Fix the comment on `three` ("three names → weight 1.0"). Replace "contention weight is clamped", "received counts…" and "uncontested items do not count positions" with:

```ts
  test('contention weight grows with each rival', () => {
    const names = [...'ABCDEFGHI'];
    const weight = (groups: string[][], extra: Partial<Snapshot> = {}) => contentionWeight(buildIndex(snap({ items: [item(1)], characters: names.map((n) => char(n)), orders: entriesFromGroups(1, groups), ...extra })), 1);
    close(weight([]), 0);
    close(weight([['A']]), 0);
    close(weight([['A'], ['B']]), 0.5);
    close(weight([['A', 'B'], ['C']]), 1); // tied raiders are separate rivals
    close(weight(names.map((n) => [n])), 4);
    close(weight([['A'], ['B'], ['C']], { received: [{ character: 'A', itemId: 1, receivedAt: 'x', awardWeight: 1 }] }), 0.5);
    close(weight([['A'], ['B'], ['C']], { characters: [char('A'), char('B'), char('C', null, { active: false })] }), 0.5);
  });
  test('award weight has a floor', () => {
    close(awardWeight(buildIndex(three([])), 1), 0.1);
    close(awardWeight(buildIndex(three([['A']])), 1), 0.1);
    close(awardWeight(buildIndex(three([['A'], ['B'], ['C']])), 1), 1);
  });
```

and in the `fairness` block:

```ts
  test('received counts pos1 x awardWeight and the order moves up', () => {
    const r = fairness(buildIndex(three([['A'], ['B'], ['C']], { received: [{ character: 'A', itemId: 1, receivedAt: '2026-12-12', awardWeight: 1.2 }] })));
    const by = Object.fromEntries(r.raiders.map((x) => [x.name, x.score]));
    close(by.A!, 1.2);
    close(by.B!, 0.5);  // two names left → weight 0.5, B is effective #1
    close(by.C!, 0.25);
  });
  test('a one-name order shows as #1 but is worth nothing', () => {
    const a = fairness(buildIndex(three([['A']]))).raiders.find((x) => x.name === 'A')!;
    expect(a).toMatchObject({ score: 0, firsts: 1, top3: 1, shared: 0 });
    expect(a.positions).toHaveLength(1);
  });
  test('two items for one slot count once', () => {
    const s = snap({
      items: [item(1, 'Staff', { slot: 'Two-hand staff' }), item(2, 'Sword', { slot: 'Main-hand sword' })], characters: [char('A'), char('B'), char('C')],
      orders: [...entriesFromGroups(1, [['A'], ['B'], ['C']]), ...entriesFromGroups(2, [['A'], ['B']])],
    });
    const a = fairness(buildIndex(s)).raiders.find((x) => x.name === 'A')!;
    close(a.score, 1);
    expect(a).toMatchObject({ firsts: 2, shared: 2 });
    expect(a.positions.map((p) => [p.itemId, p.counted])).toEqual([[1, true], [2, false]]);
  });
  test('whatIf: a new name raises the weight for everyone on the item', () => {
    const s = three([['A'], ['B']]);
    expect(whatIf(s, 1, [['A'], ['B'], ['C']]).map((d) => [d.name, d.before, d.after])).toEqual([['A', 0.5, 1], ['B', 0.25, 0.5], ['C', 0, 0.25]]);
  });
```

Add `shared: 1` to the `toMatchObject` in "scores, average and outliers". In `suggest.test.ts`, remove `decisions` and use `entriesFromGroups(2, [['A'], ['C']])`, since a one-name order no longer puts A ahead; the expected order is unchanged. In `imports.test.ts`, reword the 0.1 comment ("no loot order → minimum credit") and add:

```ts
  test('award weight comes from the saved order', () => {
    const cur = { ...current, received: [], orders: [{ itemId: 1, position: 1, character: 'Velgah' }, { itemId: 1, position: 2, character: 'Gone' }] };
    expect(planCharacters(cur, parsed).apply.newReceived[0]!.awardWeight).toBe(0.5);
  });
```

- [ ] **Step 4: Run.** Expected: FAIL.

- [ ] **Step 5: Implement.** `src/core/fairness.ts` in full:

```ts
import { buildIndex, inRaid, type Index } from './index';
import { nameKey } from './names';
import { effectiveOrder } from './positions';
import { raiderDemand } from './score';
import { countedEntries, hasSlot, type SlotEntry } from './slots';
import type { Item, OrderGroups, Settings, Snapshot } from './types';

/** `counted` is false when a better item for the same slot counts instead. */
export interface PositionValue { itemId: number; position: number; tieSize: number; value: number; counted: boolean }
export interface RaiderFairness {
  name: string; score: number; firsts: number; seconds: number; top3: number; shared: number; wants: number; received: number;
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

/** `perRival` for every other raider on the effective order: a one-name order is worth nothing. */
export function contentionWeight(ix: Index, itemId: number, groups?: OrderGroups): number {
  const names = effectiveOrder(ix, itemId, groups).reduce((n, g) => n + g.characters.length, 0);
  return ix.snapshot.settings.perRival * Math.max(0, names - 1);
}

/** Frozen on a received item at import. */
export function awardWeight(ix: Index, itemId: number): number {
  return Math.max(ix.snapshot.settings.weightFloor, contentionWeight(ix, itemId));
}

/** Items with a saved order but no slot: they can't take part in the once-per-slot rule. */
export function orderedWithoutSlot(ix: Index): Item[] {
  return ix.snapshot.items.filter((it) => inRaid(ix, it) && ix.orderOf(it.itemId).length > 0 && !hasSlot(it.slot));
}

export function fairness(ix: Index, override?: { itemId: number; groups: OrderGroups }): FairnessReport {
  const s = ix.snapshot.settings;
  const rows = new Map<string, RaiderFairness>();
  const entries = new Map<string, SlotEntry[]>();
  for (const c of ix.activeChars) {
    rows.set(nameKey(c.name), { name: c.name, score: 0, firsts: 0, seconds: 0, top3: 0, shared: 0, wants: 0, received: 0, positions: [] });
    entries.set(nameKey(c.name), []);
  }

  for (const it of ix.snapshot.items) {
    if (!inRaid(ix, it)) continue;
    for (const c of ix.activeChars) if (raiderDemand(ix, it, c).demand > 0) rows.get(nameKey(c.name))!.wants++;
    const groups = override?.itemId === it.itemId ? override.groups : undefined;
    const order = effectiveOrder(ix, it.itemId, groups);
    const names = order.reduce((n, g) => n + g.characters.length, 0);
    const cw = contentionWeight(ix, it.itemId, groups);
    for (const g of order) {
      const value = cw * positionWeight(g.position, g.characters.length, s);
      for (const n of g.characters) {
        const r = rows.get(nameKey(n));
        if (!r) continue;
        r.positions.push({ itemId: it.itemId, position: g.position, tieSize: g.characters.length, value, counted: false });
        entries.get(nameKey(n))!.push({ itemId: it.itemId, slot: it.slot, value, received: false, position: g.position });
        if (g.position === 1) r.firsts++;
        if (g.position === 2) r.seconds++;
        if (g.position <= 3) r.top3++;
        if (names > 1) r.shared++;
      }
    }
  }
  for (const rec of ix.snapshot.received) {
    const it = ix.item(rec.itemId);
    const r = rows.get(nameKey(rec.character));
    if (!inRaid(ix, it) || !r) continue;
    entries.get(nameKey(rec.character))!.push({ itemId: rec.itemId, slot: it.slot, value: s.pos1 * rec.awardWeight, received: true, position: 0 });
    r.received++;
  }
  for (const [key, r] of rows) {
    const counted = countedEntries(entries.get(key)!);
    const planned = new Set<number>();
    for (const e of counted) { r.score += e.value; if (!e.received) planned.add(e.itemId); }
    for (const p of r.positions) p.counted = planned.has(p.itemId);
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

`types.ts` and `settings.ts`: replace `weightCap` with `perRival` (0.5). `imports.ts`: import `awardWeight` instead of `contentionWeight`, and use `awardWeight: awardWeight(ix, it.itemId)`. `edits.ts`: the greater-than-zero check covers `demandHigh` only. `Settings.svelte` Fairness group: replace the cap with `['perRival', 'Weight per rival']`, relabel the floor `'Minimum credit for a received item'`, drop `weightCap` from `MIN_OF` and from the comment above it. `api.test.ts`: `{ weightCap: 0 }` and `{ weightCap: -2 }` → `{ perRival: -1 }`; assert `[demandHigh, perRival, settingsVersion]` equals `[3, 0.5, 1]`; add `{ weightCap: 2 }` to the unknown keys.

- [ ] **Step 6: Run all three checks and commit**

```bash
git add src tests && git commit -m "feat: score fairness by rivals with each slot counted once"
```

---

### Task 4: Remove contested

**Goal:** No code reads or writes the contested flag; every item has an order editor and every saved order is exported.

**Files:**
- Modify: `src/core/types.ts`, `src/core/score.ts`, `src/core/positions.ts`, `src/core/fairness.ts`, `src/core/export/gargul.ts`, `src/core/export/sheetCsv.ts`, `src/core/export/tmbChecklist.ts`
- Modify: `src/worker/db.ts`, `src/worker/routes/edits.ts`
- Modify: `src/web/lib/api.ts`, `src/web/lib/store.svelte.ts`, `src/web/screens/Items.svelte`, `ItemDrawer.svelte`, `OrderEditor.svelte`, `Exports.svelte`, `Fairness.svelte` (one word)
- Test: `tests/core/score.test.ts`, `tests/core/exports.test.ts`, `tests/worker/api.test.ts`, `tests/worker/exports.test.ts`

**Acceptance Criteria:**
- [ ] `grep -rniE "contested" src` finds only the old key names in `settings.ts` `RENAMED`
- [ ] Saving an order leaves the database's `contested` value alone
- [ ] Every item shows the editor to officers; visitors see saved orders only
- [ ] An officer's unsaved edits survive a failed save or a lapsed sign-in
- [ ] One-name orders are exported

**Verify:** all three checks, plus the grep above

**Steps:**

- [ ] **Step 1: Tests first.**

`score.test.ts`: replace the `contested` block with one test, and `contestedScore` with `demandScore` elsewhere:

```ts
test('demand score sums over raiders', () => {
  const ix = buildIndex(snap({ items: [item(1), item(2)], characters: ['A', 'B', 'C'].map((n) => char(n, 'p')), simResults: [sim('p', 1, 'need'), sim('p', 2, 'if_free')] }));
  expect([1, 2].map((id) => demandScore(ix, ix.item(id)!))).toEqual([3, 1.5]);
});
```

`exports.test.ts`: remove both `decisions` entries. Gargul expects `'10,C\n20,A,B|C,D\n30,A\n'`. In the checklist test, change the item 30 prio to `{ itemId: 30, character: 'C', rank: 2, isReceived: false }` and expect `'30:add:A:->1:false', '30:remove:C:2>-:false'`. Add an item 50 with no order and a prio for `A` at 1, and expect `'50:remove:A:1>-:false'` (add the item inside this test only). Sheet CSV:

```ts
    expect(parseCsv(itemsCsv(ix))).toEqual([['Boss', 'Item', 'Names'], ['Bandalar', 'Dreampiercer', '2'], ['Bandalar', 'Quiet Ring', '1'], ['Bandalar', 'Seed of Eternity', '4']]);
    expect(parseCsv(priorityCsv(ix))).toEqual([['Item', 'Order'], ['Dreampiercer', 'D', 'C'], ['Quiet Ring', 'A'], ['Seed of Eternity', 'A', 'B|C', 'D']]);
```

Add an Onyxia's Lair item with an order and check that Gargul includes it.

`tests/worker/api.test.ts`: rename the first order test to "save, version bump, conflict", expect decisions `[{ itemId: 1, note: null, version: 1 }]`, and add:

```ts
    expect(await env.DB.prepare('SELECT contested FROM decisions WHERE item_id = 1').first()).toEqual({ contested: 'auto' });
```

The note test keeps sending `contested: 'yes'` (a page left open across the deploy) and also asserts that the column is still `auto`. Follow it with a save that omits the field: `put('/api/decisions/1', { note: 'hunters first', version: 2 }, cookie)` returns 200. Its note text stays the same because a later conflict test reads it. Elsewhere drop `contested` from decision bodies. `tests/worker/exports.test.ts`: insert the decision without `contested`.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Core.** `types.ts`: delete `Contested`; `Decision` is `{ itemId: number; note: string | null; version: number }`. `score.ts`: delete `Suggestion`, `suggestion`, `effectiveContested`; rename `contestedScore` to `demandScore`. Exports: drop the `effectiveContested` import and conditions (`tmbChecklist.ts` always fills `ours`). Add to `positions.ts`:

```ts
/** Raiders on the item's effective order. */
export function nameCount(ix: Index, itemId: number, groups?: OrderGroups): number {
  return effectiveOrder(ix, itemId, groups).reduce((n, g) => n + g.characters.length, 0);
}
```

Use it in `fairness.ts` `contentionWeight` (`perRival * Math.max(0, nameCount(ix, itemId, groups) - 1)`) and in `sheetCsv.ts`:

```ts
export function itemsCsv(ix: Index): string {
  return toCsv([['Boss', 'Item', 'Names'], ...raidItems(ix).map((i) => [i.boss, i.name, String(nameCount(ix, i.itemId))])]);
}
```

- [ ] **Step 4: Worker.** `db.ts`: drop `contested` from the decisions mapping and the `Contested` import; replace `setDecisionStmt` with:

```ts
export function setNoteStmt(db: D1Database, itemId: number, note: string | null) {
  return db.prepare('UPDATE decisions SET note = ? WHERE item_id = ?').bind(note, itemId);
}
```

`edits.ts`: delete `CONTESTED` and the `UPDATE decisions SET contested` statement; the decisions route reads `{ note, version }`, checks only `version` (message `Expected { note, version }`), calls `setNoteStmt`, and audits `{ note }`.

- [ ] **Step 5: Client.** `api.ts`: `saveNote: (itemId: number, note: string | null, version: number) => call<{ version: number }>('PUT', \`decisions/${itemId}\`, { note, version })`. `store.svelte.ts`: replace `saveDecision` with `saveNote(itemId: number, note: string | null) { return this.write(() => api.saveNote(itemId, note, this.version(itemId))); }`.

- [ ] **Step 6: Screens.**

`ItemDrawer.svelte`: remove the toggle, tag, auto text, their script values and `.seg` styles. Always render `<OrderEditor {itemId} />`. Save the note with `store.saveNote(itemId, note || null)`.

`Items.svelte`: `Filter = 'all' | 'discussion' | 'noorder'`. Rows drop `contested` and `undecided` and gain:

```ts
      saved: ix.orderOf(item.itemId).length > 0,
      names: nameCount(ix, item.itemId),
```

One chip `No loot order · {counts.noOrder}` (rows where `!r.saved`) replaces the two. Add an Order column after Want: `<td class="num">{r.saved ? r.names : '—'}</td>`; widths 40/18/24/8/10%.

`OrderEditor.svelte`:

```ts
  const suggested = $derived(officer ? suggestOrder(ix, itemId) : []); // visitors only see saved orders
  const start = () => (saved.length ? saved : suggested).map((g) => [...g]);
```

Move `suggested` above `start`. A sign-in change must swap the suggestion in or out, but only if the list is untouched: `/me` is reloaded after every write, even a failed one, so a lapsed session must not wipe an officer's edits. Replace the reset effect (import `untrack` from `svelte`):

```ts
  let lastSaved: OrderGroups | null = null;
  let lastConflicts = -1;
  let lastOfficer: boolean | null = null;
  let lastStart: OrderGroups = [];
  $effect(() => {
    const c = store.conflicts, o = officer;
    const untouched = untrack(() => sameOrder(groups, lastStart));
    if (lastSaved === null || c !== lastConflicts || !sameOrder(saved, lastSaved) || (o !== lastOfficer && untouched)) {
      groups = start();
      lastStart = start();
      lastSaved = saved.map((g) => [...g]);
      lastConflicts = c;
    }
    lastOfficer = o;
  });
```

 Rename `isSuggestion` to `unsaved` everywhere, and show the tag as `{sameOrder(groups, suggested) ? 'Suggested, not saved' : 'Not saved'}`. After the list: `{#if !officer && groups.length === 0}<p class="muted small">No loot order yet.</p>{/if}`.

`Fairness.svelte`: "Wants {sel.wants} contested items" → "Wants {sel.wants} items" (Task 5 rewrites the rest of the line).

`Exports.svelte`: Gargul text "Every saved loot order, received raiders left out."; items.csv text "(every drop, with the number of names on its order)".

- [ ] **Step 7: Run all three checks and the grep, then commit**

```bash
git add src tests && git commit -m "feat: drop contested, give every item a loot order"
```

---

### Task 5: Fairness screen

**Goal:** The Fairness screen shows shared orders, which items did not count, and items missing a slot.

**Files:**
- Modify: `src/web/screens/Fairness.svelte`
- Test: `tests/core/fairness.test.ts`

**Acceptance Criteria:**
- [ ] A Shared column shows how many orders each raider shares
- [ ] Items that did not count are muted and marked "same slot"
- [ ] Ordered items with no slot are listed above the table, and each opens its item

**Verify:** `npm run test:core` and `npm run typecheck` → pass

**Steps:**

- [ ] **Step 1: Test `orderedWithoutSlot`** in `fairness.test.ts`:

```ts
test('orderedWithoutSlot lists in-raid items with an order and no slot', () => {
  const ix = buildIndex(snap({ items: [item(1), item(2, 'Ring', { slot: 'Finger' }), item(3), item(4, 'Other', { raid: 'Barrow Deeps' })], characters: [char('A')], orders: [1, 2, 4].flatMap((id) => entriesFromGroups(id, [['A']])) }));
  expect(orderedWithoutSlot(ix).map((i) => i.itemId)).toEqual([1]);
});
```

- [ ] **Step 2: Screen.** Import `orderedWithoutSlot`; `const noSlot = $derived(orderedWithoutSlot(ix));` and `const open = (id: number) => { store.selectedItem = id; location.hash = '#/items'; };` (use it in the raider panel too). Above the table:

```svelte
{#if noSlot.length}
  <p class="muted" style="font-size:13px"><span class="tag warn">No slot</span> {noSlot.length} {noSlot.length === 1 ? 'item counts' : 'items count'} separately until {noSlot.length === 1 ? 'its slot is' : 'their slots are'} known. Fetch the sims on the Imports tab first, then fill in any that are left by hand:
    {#each noSlot as it, i (it.itemId)}{i ? ', ' : ' '}<button class="linklike item-name" onclick={() => open(it.itemId)}>{it.name}</button>{/each}
  </p>
{/if}
```

Add `<th scope="col" style="width:9%">Shared</th>` after Top 3, with `<td class="num">{r.shared}</td>`; reduce the score column to 27%. Panel text: `Wants {sel.wants} items · on {sel.positions.length} loot orders, {sel.shared} shared · received {sel.received}.` Position rows get `class:off={!p.counted}` on the `li` and, after the value, `{#if !p.counted} · same slot{/if}`; style `.positions li.off { opacity: .55; }`. Under the table, add: "Shared is the number of loot orders with at least one other raider. Each gear slot counts once."

- [ ] **Step 3: Run the checks and commit**

```bash
git add src tests && git commit -m "feat(web): show shared orders, same-slot items and missing slots"
```

---

### Task 6: Check it in the running app

**Goal:** The first pass, loaded into a local copy, behaves as the spec says in a browser.

**Files:** none changed unless a defect turns up. Seed SQL goes in the session scratch folder, not the repo.

**Acceptance Criteria:**
- [ ] Fairness shows average 5.45, Thirty Rack ahead, Erboda Everforge behind; Thirty's two staves, Shockseed Amulet and Shawl of the Seventh Vision read "same slot"
- [ ] An item with no order can be given one by an officer, and it appears in the Gargul text
- [ ] Signed in, an item with demand and no order shows "Suggested, not saved", then "Not saved" once reordered or added to
- [ ] Signed out, both items without an order read "No loot order yet."
- [ ] Unticking Onyxia's Lair removes its items; the last raid cannot be unticked and saved

**Verify:** the list above, by hand, plus all three checks once more

**Steps:**

- [ ] **Step 1: Local setup.** `.dev.vars` from `.dev.vars.example` with throwaway values (it is git-ignored), then `npm run db:migrate:local`. Generate INSERTs for items, characters and `loot_order` from `tests/fixtures/first-pass.json`, taking names and raids from `tests/fixtures/tmb-forever-loot.csv` where present, otherwise Hyjal Summit. Also seed two Hyjal items from that CSV with no order: one with `wishlist_entries` rows for two of the raiders, one with no demand. Load with `npx wrangler d1 execute loot-council --local --file <seed.sql>`. Never pass `--remote`.
- [ ] **Step 2: Run** `npm run dev`, open `/cringe/loot-council/`, and work through the criteria. Stop the server afterwards.
- [ ] **Step 3: Review the whole branch** with superpowers-extended-cc:requesting-code-review, and fix what it finds.

Deploying is not part of this plan. The spec's "Before deploying" section has the hidden-orders query and the Onyxia steps.
