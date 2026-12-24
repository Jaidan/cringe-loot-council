# Loot Council tool: design

Date: 2026-12-16
Status: approved in brainstorming, pending written-spec review
Updated by: `2026-12-21-orders-on-every-item-design.md` (removes the contested flag, changes fairness weights, raids, slots, exports and settings names; where the two differ, the newer spec wins)

## Purpose

The guild (<Cringe>, WoW Forever) runs a transparent loot council. Before a raid tier's loot drops, officers go through every item, mark the highly contested ones, and set a fixed loot order for each contested item. In past tiers this lived in a Google Sheet (example: "Cringe WotLK Loot": an Items tab with a per-item Highly Contested TRUE/FALSE, and Priority List tabs with one row per contested item followed by player names in order).

This tool replaces that sheet with a web app that:

1. Loads every drop of the current raid.
2. Scores how contested each item is from sim data and TMB wishlists.
3. Lets officers mark items contested and set each contested item's loot order.
4. Checks that the planned orders are fair across raiders, live while officers edit.
5. Exports the orders to Gargul (in game) and as a checklist of changes to make in thatsmybis.com (TMB), and stays current as loot is handed out.

## Scope

In scope for v1:

- One raid, Hyjal Summit, for one raid group: the guild's 20-player team.
- A roster of any size (expected 22-24 raiders, with a few absent each week). All active raiders count equally; there is no core/sub distinction. Each raider has an active/inactive flag so leavers stop counting without losing history.
- Officer editing and a public read-only view.

Out of scope for v1 (the data model must not prevent them):

- Barrow Deeps (10-player, two groups) and Onyxia's Lair (pugged). Items carry a `raid` field so they can be added later.
- Multiple raid groups with separate orders.
- Automatic fetching from TMB (it needs a Discord session cookie; officers upload exports by hand instead).
- Writing prios into TMB (TMB has no prio import; the tool produces a checklist instead).
- A live Google Sheets sync (CSV export only).
- Attendance.

## Decisions

| Topic | Decision |
|---|---|
| Source of truth for loot orders | This tool. It exports to Gargul and produces a TMB change checklist. TMB stays the record raiders see. |
| Hosting | Standalone Cloudflare Worker with static assets and D1, served on a route under Lyporp's site: `lyporp.com/cringe/loot-council/*`. Base path is configurable, so a subdomain also works. |
| Officer sign-in | Reuse Lyporp's site sign-in: the Worker forwards the visitor's cookie to `GET /cringe/api/me` and allows writes only when it reports an officer. Fallback 1: Cloudflare Access on write routes. Fallback 2: a shared officer passphrase. |
| Main screen layout | Option A from the UI canvas: items table grouped by boss, with a side drawer for the selected item. No Decision column; filter chips cover contested state. |
| Tunables | All scoring and fairness weights live in a settings record editable in the UI. Scores are computed, never stored, so changes apply immediately. |

UI canvas (mockups): https://claude.ai/artifact/Hebw6GGHxDH5UrGRm8aBLH. It shows layout A, the fairness view, and two rejected layouts (B, C) kept for reference.

## External data and formats

All facts below were checked on 2026-12-16; sources are listed at the end.

### TMB Forever loot table (items)

- Public CSV, no login: `https://thatsmybis.com/loot/table/forever/csv`
- Header: `instance_name,source_name,item_name,item_quality,item_id,url`
- At time of writing: 286 items (Hyjal Summit 206, Barrow Deeps 55, Onyxia's Lair 25). URLs are `https://forever.wowhead.com/item=<id>`.
- It has no slot or armor type. Forever loot is still being discovered, so officers must be able to add and edit items by hand.

### Lyporp loot sims (per-spec demand)

- `https://lyporp.com/cringe/loot-sims/<slug>`: one HTML page per spec. 21 slugs: warrior-fury, warrior-fury-2h, warrior-arms, warrior-protection, paladin-retribution, paladin-protection, hunter-weave, hunter-melee, hunter-ranged, rogue, rogue-assassination, rogue-subtlety, priest-shadow, shaman-elemental, shaman-enhancement, mage-fire, mage-frost, warlock, druid-balance, druid-feral-cat, druid-feral-bear.
- Per item: rating (Need / If free / Pass), gain (DPS, or TPS for tanks), slot, armor type, item level, Wowhead item id, and source ("Comes from: ... token · boss · raid").
- Healers are not simmed.
- No machine-readable file is published. The plan: ask Lyporp for a JSON or CSV export with the fields above. If none is available, the importer parses the spec pages' HTML. Either way the importer produces the same internal `sim_results` rows.

### TMB guild exports (roster, wishlists, prios, received)

- `https://thatsmybis.com/{guildId}/{slug}/export/characters-with-items/json` (officer login required; downloaded by hand and uploaded to the tool).
- Per character: `name, class, spec, archetype, sub_archetype, is_alt, raid_group_name, ...` and arrays `wishlist[]`, `prios[]`, `received[]`. Each entry has `item_id, name, ...` and `pivot.{order, is_offspec, is_received, received_at, list_number, raid_group_id}`.
- Field names come from community parsers, not TMB docs. The importer must be checked against a real export, and it must reject TMB's login page (an HTML upload) with a clear message.

### Gargul prio import (output)

- Gargul's TMB import accepts plain CSV, one line per item: `itemID,player1,player2|player3,player4`. List order is rank; `|` joins tied players. The first line must match `^[0-9]+,`.
- Gargul is maintained for Forever (interface 16001).

### Gargul → TMB (already works, not our concern)

Gargul's "TMB" loot export (`dateTime,character,itemID,offspec,id`) imports into TMB's Assign Loot CSV import, with duplicate rejection by `id`. Officers keep doing this. The tool then picks up received loot from the next TMB export.

## Architecture

```
Browser (SPA, Vite + Svelte)                 Cloudflare Worker (Hono)                 D1
  Items / Fairness / Roster /   ── fetch ──►  GET  /api/...   public read          ◄──►  tables
  Imports / Exports / Settings                POST /api/...   officer only
  uses shared `core` for live                   │
  what-if previews                              └─► GET lyporp.com/cringe/api/me (cookie forwarded)
```

One repo, TypeScript throughout, three units:

- **`core/`**: pure functions with no I/O, shared by Worker and browser. This is where the logic lives and where most tests go.
  - `parse/`: TMB loot CSV, TMB characters JSON, Lyporp sim data (JSON and HTML), each to typed records or a list of row errors.
  - `score.ts`: demand per (item, raider) and contested score per item.
  - `fairness.ts`: position values, raider scores, roster average, outliers, and what-if deltas for a proposed move.
  - `suggest.ts`: suggested starting order for an item.
  - `export/gargul.ts`, `export/tmbChecklist.ts`, `export/sheetCsv.ts`.
- **`worker/`**: Hono routes, the auth middleware, D1 queries and the static asset server. It holds no scoring logic, which comes from `core`.
- **`web/`**: the SPA. It renders data from the API and runs `core` locally for instant what-if numbers while dragging.

## Data model (D1)

- `items`: `item_id` (PK), `name`, `raid`, `boss`, `slot`, `armor_type`, `ilvl`, `quality`, `token_for` (nullable JSON array of class-piece item ids), `is_manual`, `updated_at`. Once an officer edits an item by hand (`is_manual` true), imports never overwrite it.
- `characters`: `name` (PK), `class`, `tmb_spec`, `sim_profile` (nullable Lyporp slug), `active`, `updated_at`. The TMB import keeps only non-alt characters (`is_alt` false) whose `raid_group_name` equals the raid group name in `settings`. A raider missing from a later import is set inactive, never deleted.
- `sim_results`: (`sim_profile`, `item_id`) PK, `rating` (need | if_free | pass), `gain`, `metric` (dps | tps).
- `wishlist_entries`: `character`, `item_id`, `rank`, `is_offspec`, from the latest TMB import (replaced on each import).
- `received`: (`character`, `item_id`, `received_at`) PK, `award_weight`. Only items present in `items` are kept; other tiers' loot is ignored. Imports merge: new rows are inserted with `award_weight` = the item's contention weight at that moment, existing rows are never changed (their weight stays frozen), and rows missing from a later import are kept.
- `tmb_prios_snapshot`: `item_id`, `character`, `rank`, from the latest TMB import (replaced on each import).
- `decisions`: `item_id` (PK), `contested` (yes | no | auto), `note`, `version`.
- `loot_order`: `item_id`, `position`, `character`, where tied raiders share a position. Positions use competition ranking: two raiders tied at #1 are both stored as 1 and the next raider is 3, so a tie spans positions k..m. Concurrency uses `decisions.version`; `loot_order` has no version column of its own.
- `settings`: a single row of JSON holding every tunable below, plus `version` for concurrency and the raid group name used by the TMB import.
- `imports`: `id`, `kind`, `filename`, `uploaded_by`, `uploaded_at`, `summary`.
- `checklist_ticks`: (`item_id`, `kind` (add | move | remove), `character`, `target_position`) PK, `ticked_by`, `ticked_at`. A tick whose step no longer appears in the recomputed checklist is ignored and removed on the next TMB import.
- `audit_log`: `at`, `who` (officer identity from sign-in), `action`, `target`, `before`, `after`.

### Tier tokens

The loot order is set on the item that actually drops. For tier pieces that is the token (e.g. "Corrupted Pauldrons of the Harbinger" from Kathris the Haunted), and Gargul and TMB key on it too. `token_for` lists the class pieces the token buys. A raider's demand for the token is the max of their demand over its pieces; the token's contested score then sums over raiders as for any item. Token mappings are seeded from Lyporp's sim data, which names the token for each tier piece, and can be edited by hand.

### Sim profiles

Each raider's `sim_profile` picks which Lyporp page represents them. It's guessed from TMB class and spec on import (e.g. Warrior/Fury → `warrior-fury`) and officers can change it, e.g. to `warrior-fury-2h` or `hunter-weave`. Healers have none.

## Scoring: how contested an item is

For each item and each active raider:

- sim weight: Need = `simNeed` (1.0), If free = `simIfFree` (0.5), Pass or no data = 0.
- wishlist weight: rank 1-3 = `wlTop` (1.0), rank 4-10 = `wlMid` (0.75), lower = `wlLow` (0.5), off-spec = `wlOffspec` (0.25).
- An off-spec wishlist entry always gets `wlOffspec`, whatever its rank.
- demand = max(sim weight, wishlist weight).
- A raider who has already received the item adds no demand to it.

An item's contested score is the sum of demand over active raiders, with tokens summing their pieces as above.

- Suggested contested: score ≥ `contestedAt` (3.0). Suggested not contested: score ≤ `uncontestedAt` (1.5). Between the two: borderline.
- `decisions.contested = auto` follows the suggestion; yes/no overrides it.
- "Needs discussion" flag: any raider where sim and wishlist disagree (Need or If free with no wishlist entry, or wishlisted with a sim rating of Pass).

Values in parentheses are defaults, stored in `settings`.

## Fairness: are the planned positions balanced?

Officers preset every contested item's loot order before loot drops. Fairness checks that no raider ends up with far more or far less expected loot than the rest.

- Contention weight of an item = min(`weightCap` (2.0), max(`weightFloor` (0.1), contested score / `contestedAt`)).
- Position weight: #1 = `pos1` (1.0), #2 = `pos2` (0.5), #3 = `pos3` (0.25), #4 and lower = `posRest` (0.10). Raiders tied across positions k..m each get the average of those positions' weights.
- Position value = contention weight × position weight.
- Effective positions: in each order, received and inactive raiders are skipped and the rest are renumbered (old #2 becomes #1 once #1 has received the item; competition ranking is kept for ties). Fairness, suggestions and the Gargul export all use effective positions.
- Received items count as `pos1` × their frozen `award_weight`, whether or not the item was contested (an uncontested item's weight is near `weightFloor`).
- A raider's fairness score is the sum of their position values over contested items with an order, plus their received items.
- Roster average is the mean over active raiders. Outliers: above `aheadAt` × average (1.5) is "well ahead"; below `behindAt` × average (0.5) is "well behind".
- What-if: for a proposed drag in a loot order, `core` returns the score change for every raider whose position changes, and the UI shows it before the drop is committed.
- The position curve is a starting guess and is expected to be tuned after the first real session.

## Loot orders

- Only items whose effective contested state is yes have a loot order. Saving an order on an item set to auto changes it to yes, so a later score change can't silently drop the order. If an officer sets an item to no, its order is kept but hidden, and it's left out of exports and fairness until the item is set back to yes.
- New orders start from a suggestion: raiders with demand > 0, sorted by demand (high first), then fairness score (low first), then sim gain (high first). Officers then drag, tie, and remove freely. The tool never reorders a saved order by itself.
- When an import shows a raider received an item, they're shown struck through ("Received Dec 12") and left out of exports.
- Saves send the item's `version`. If another officer saved first, the save is rejected with the latest order so the officer can redo the change on it.

## Screens

All screens are read-only unless the visitor is a signed-in officer.

1. **Items** (main, layout A): filter chips (contested = effective yes; needs discussion = the disagreement flag; undecided = `contested` still auto), boss filter and search. Tables per boss with columns Item, Slot, Demand (bar + score) and Want (count). Selecting a row opens the drawer:
   - contested toggle (contested / not contested / auto);
   - loot order with drag, ties and received entries, plus live fairness deltas while dragging;
   - who wants it, with sim rating and gain, wishlist rank, and disagreement flags;
   - officer note (officers only: the API leaves `note` out of responses to anyone who isn't a signed-in officer).
2. **Fairness**: roster average, counts of well-ahead and well-behind raiders, and a table of raiders with score bar and average marker, #1, #2, top-3, wants and received counts. A selected-raider panel lists their positions, and the position weights can be edited inline.
3. **Roster**: raiders with class, TMB spec, sim profile (editable) and active flag. Warns about raiders who can't be scored (no sim profile and empty wishlist).
4. **Imports**: upload the TMB loot CSV, the TMB characters JSON or Lyporp sim data. Each upload shows a preview diff (e.g. "+3 characters, 47 wishlist changes, 6 new received items") and changes nothing until Apply. Items can be added or edited by hand.
5. **Exports**: Gargul prio string with copy button; TMB checklist; sheet CSV download.
6. **Settings**: every tunable above.

## Exports

- **Gargul**: one line per contested item with a non-empty order: `itemID,name1,name2|name3,...`. It skips received raiders and inactive raiders, and items with an empty order.
- **TMB checklist**: compares the tool's effective positions with `tmb_prios_snapshot` from the latest TMB import, ignoring prio entries TMB already marks received. Per item it lists the steps to match: add X at #n, move Y from #a to #b, remove Z. Officers tick steps as they go; ticks are stored in D1, so all officers see the same progress. The list empties once a new TMB import confirms the changes.
- **Sheet CSV**: two files matching the old sheet. `items.csv`: boss, item, contested TRUE/FALSE. `priority.csv`: item followed by names in order, with ties joined by `|`.

## Error handling

- **Imports:** each parser returns typed rows plus row-level errors, and the preview shows both. An upload that looks like TMB's login page, or has the wrong headers, is rejected with a message naming the expected file. Apply runs in one D1 batch, so it all lands or nothing does.
- **Cross-site writes:** write routes require `Content-Type: application/json` and an `Origin` header matching the site, since auth rides on a forwarded cookie.
- **Auth:** if `/cringe/api/me` fails or times out, writes are refused (fail closed) and the page stays readable. The UI shows "Sign-in check failed". It's not shown as "not an officer".
- **Concurrency:** a stale loot order or decision save is rejected (see Loot orders). Settings use the same version check.
- **Unknown names:** a wishlist or received entry for a character not on the roster is reported in the import preview and skipped.
- Every write goes to `audit_log`.

## Testing

- **`core`** (most of the logic): Vitest unit tests.
  - Parsers run against fixtures: the real Forever loot CSV, a hand-made TMB characters JSON matching the documented fields, and saved Lyporp spec pages.
  - Scoring, token summing, fairness (ties, received, inactive raiders), suggestions, and each export format are tested.
  - Gargul output is checked against the format Gargul's `TMB:import` CSV path accepts.
- **`worker`**: integration tests with `@cloudflare/vitest-pool-workers` and a local D1. They cover read routes, officer-only writes (with `/me` stubbed: officer, non-officer, failure), import apply and rollback, and version conflicts.
- **`web`**: no automated UI tests in v1. Check by hand against the mockups.

## Open items (confirm before or during implementation)

1. With Lyporp: permission for the `/cringe/loot-council/*` Worker route, and confirmation that `/cringe/api/me` exposes the officer flag in a stable shape.
2. With Lyporp: a JSON or CSV export of sim results. Otherwise the HTML parser is the importer.
3. Check the TMB characters JSON importer against a real export from the guild.
4. Item slot and armor type for drops without sim data: officers fill them in by hand in v1.

## Sources

- TMB: https://thatsmybis.com/loot/table/forever/csv, https://thatsmybis.com/wiki/exports, https://thatsmybis.com/wiki/loot-assignment, https://thatsmybis.com/wiki/prios
- Community TMB parsers: https://github.com/rashad-malik/letmelcthatforyou, https://github.com/cr0ok/ultra
- Gargul: https://github.com/papa-smurf/Gargul (Classes/TMB.lua, Classes/Exporter.lua)
- Lyporp loot sims: https://lyporp.com/cringe/loot-sims/
- Old sheet: "Cringe WotLK Loot" (Google Sheets, guild-internal)
