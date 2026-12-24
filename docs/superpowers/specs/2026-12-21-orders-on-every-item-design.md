# Loot orders on every item, fairness by rivals and slot: design

Date: 2026-12-21
Status: approved and implemented on branch loot-order-every-item
Changes: `2026-12-16-loot-council-design.md`. Where the two differ, this one wins.

## Why

In the first loot pass, officers could only set a loot order on an item marked contested, so they marked nearly every item. Fairness then counted all of them: 59 of the 90 saved orders have one or two names, and they produced about 30% of all fairness points (estimated by counting every listed name as full demand). The contention weight also came from sims and wishlists, not from the order the council saved, so it could miss healers, who have no sims. Raiders were also credited for items they could never wear together, such as a staff and a main hand with an off-hand.

## Decisions

| Topic | Decision |
|---|---|
| Contested | Removed as a concept: no toggle, no auto suggestion, no filter, no effect on orders, exports or fairness. |
| Loot order | Every item has the order editor (add, reorder, tie, save). |
| Fairness | Every saved order counts, weighted by how many rivals each raider has on it. |
| Slots | A raider gets credit only for the best set of items they could wear at once. |
| Raids | Onyxia's Lair counts alongside Hyjal Summit, because the guild clears it with its 20-player team. |
| Demand | Demand scores and the demand bar stay, as a visual and as input to suggested orders. |

## Fairness

Contention weight of an item = `perRival` × (names on the effective order − 1). `perRival` defaults to 0.5 and there is no cap.

| Names | 1 | 2 | 3 | 5 | 7 | 9 |
|---|---|---|---|---|---|---|
| Weight | 0 | 0.5 | 1.0 | 2.0 | 3.0 | 4.0 |

- A one-name order adds nothing to anyone's score. That is what replaces the contested flag. It still appears in the #1, #2, Top 3 and raider panel counts, with value 0.00.
- Names are counted on the *effective* order, as for positions today: received and inactive raiders are skipped. Tied raiders each count as one name.
- Position weights, ties, roster average and the ahead/behind thresholds are unchanged.
- Only saved orders count. A suggested order counts once it is saved. What-if keeps working: adding or removing a name changes the weight for everyone on the item, and the deltas show that.
- Received items still count as `pos1` × `award_weight`, frozen at import. For new rows, `award_weight` = max(`weightFloor` (0.1), contention weight just before the import). An item with no order or one name therefore gives the small minimum credit. Existing rows are not recalculated.
- "Wants" on the Fairness screen counts every item in the raid the raider has demand for.
- `RaiderFairness` gains `shared`: the number of effective orders the raider is on with at least one other person.

### Each slot counts once

A raider's score is the sum of their slot groups, not of every item.

| Group | What counts | Slot text |
|---|---|---|
| Weapons | The better of the best two-hander, or the best one-hand set | starts with `Two-hand`, `One-hand`, `Main-hand`, `Off-hand`, `Held In Off-hand` or `Shield` |
| Finger, Trinket | The best two of each | `Finger`, `Trinket` |
| Every other slot | The best one | the slot text itself |

- A one-hand set is up to two different items: at most one that is main-hand only and at most one that is off-hand only. `One-hand` items fit either hand. A single item is a valid set.
- Slot text is matched ignoring case, spaces and hyphens, because officers can type it by hand.
- The Imports form offers the known slot names, because other wording counts as a separate slot.
- Candidates are the raider's planned positions and their received items in that group. The group's value is the best wearable set, but never less than the sum of what they have received there. So a received item fills its slot, and a planned item there adds only what it is worth beyond that.
- When two sets tie, the one with more received items wins, then the one with more items, then the higher position, then the lower item id, so the result is stable.
- An item with no slot is its own group and counts in full.
- `PositionValue` gains `counted`. #1, #2, Top 3, `shared` and the raider panel still include every order.
- The name count behind the contention weight is unchanged: a raider on both a staff and a sword is a rival on both.

The sim import must also give tier tokens a slot. Today it maps a token to its pieces but leaves the token's own slot empty, so tokens would escape this rule. When a token has no slot, it takes the slot of the piece being mapped. Hand-edited items are still left alone.

### Replay of the first pass

With position weights at defaults, nothing received, and slots from Wowhead, the roster average is 5.45. Thirty Rack is well ahead at 1.59× and Erboda Everforge is well behind at 0.48×. Everyone else is inside the thresholds.

## Raids

- The `raid` setting becomes `raids`, a list. The default is Hyjal Summit and Onyxia's Lair. `inRaid` is true when the item's raid is in the list, so items, fairness, suggestions, exports and the received import all follow it.
- `mergeSettings` turns a saved `raid` into a one-entry list when `raids` is absent. The Worker requires a non-empty list of non-empty names.
- Settings shows a checkbox for each raid found in the item table. At least one must stay ticked.
- Items and Fairness headings list the raids. When adding an item by hand, officers pick its raid from the list.
- Barrow Deeps stays off.

## Orders and exports

- Saving an order no longer touches `decisions.contested`.
- Gargul, `priority.csv` and the TMB checklist cover every item in the raid with a non-empty effective order.
- The TMB checklist gives remove steps for an item's TMB prios when the tool has no order for it, as it does today for uncontested items.
- `items.csv` keeps one row per drop, with columns `Boss,Item,Names`. `Names` is the number of names on the effective order and replaces `Highly Contested`.

## Screens

- **Items table:** keeps Item, Slot, Demand and Want. A new Order column shows the number of names on the effective saved order, or a dash if no order is saved. A saved order whose raiders have all received the item or gone inactive shows 0.
- **Items filters:** the Contested and Undecided chips are replaced by one "No loot order" chip, for items with no saved order. Needs discussion, boss and search stay.
- **Item drawer:** the contested toggle, tag and auto-suggestion text go. The order editor always shows. If there is no saved order and nobody has demand, the list is empty and officers can add raiders. Visitors see saved orders only, never suggestions; with none saved they see "No loot order yet." An unsaved list is tagged "Suggested, not saved" only while it matches the suggestion, otherwise "Not saved".
- **Fairness:** a Shared column shows `shared`, so a low score can be read as "little competition" when that is the reason. The raider panel text drops the word contested, and items that did not count are muted and marked "same slot". If any item with an order has no slot, a line above the table says how many and lists them, linking to each.
- **Settings:** the Contested group becomes "Demand bar", with "High demand at or above" and "Low demand at or below". The Fairness group drops the cap, adds "Weight per rival", and relabels the floor "Minimum credit for a received item".
- **Exports:** wording no longer mentions contested.

## Data and API

- **Settings keys:** add `perRival` (0.5), remove `weightCap`. Rename `contestedAt` to `demandHigh` (3.0) and `uncontestedAt` to `demandLow` (1.5). They now only drive the demand bar's color and width. `mergeSettings` reads the old names when the new ones are absent, so saved values carry over. `demandHigh` must be above zero; `perRival` must not be negative.
- **Database:** no migration. `decisions` still holds the note and version. Its `contested` column is left in place, no longer read or written.
- **Rollback:** no rows are lost, but the old code would hide orders first saved after the deploy when demand is low. After rolling back, set `contested = 'yes'` on every item with an order, and re-enter any custom `contestedAt`, `uncontestedAt` and `weightCap`.
- **API:** `PUT /decisions/:id` takes `{ note, version }`. A `contested` field from a page left open across the deploy is ignored. A settings save from such a page that uses an old key is rejected with a 400, and a reload fixes it. The snapshot no longer includes `contested`.
- **Removed from core:** the `Contested` type, `suggestion` and `effectiveContested`. `contestedScore` becomes `demandScore`.

## Before deploying

Orders saved on items marked "Not contested", or set back to Auto with low demand, are hidden today and will show, export and count after the deploy. Review this list. Some `auto` rows are already visible, so do not clear it in bulk. To clear a stale order, set the item to Contested, remove every raider and save.

After deploying, run the sim import again. Tier tokens already in the database have no slot until then, so they would escape the once-per-slot rule.

Pages left open across the deploy show no items until reloaded, so officers should reload.

Two more things to know about adding Onyxia:

- If settings were ever saved, the live list will start as Hyjal Summit only. Tick Onyxia's Lair in Settings after deploying.
- The next TMB characters import will bring in all Onyxia loot TMB has recorded for the raiders, including from before the guild ran it as a team, and it will count toward fairness. The TMB checklist will also ask to remove Onyxia prios the tool has no order for.

Query for the hidden orders:

```sql
SELECT i.item_id, i.name, d.contested, o.position, o.character
FROM decisions d JOIN items i ON i.item_id = d.item_id JOIN loot_order o ON o.item_id = d.item_id
WHERE d.contested <> 'yes' ORDER BY i.name, o.position;
```

## Testing

- **Core:** the weight for 1, 2, 3 and 9 names; ties count as separate names; received and inactive raiders are not rivals; what-if when a name is added; the first-pass list as a fixture (all 90 items in the configured raid, the 20 named raiders active), checked against the replay figures above; staff against sword and off-hand; two one-handers; two main-hand-only items; three rings; a received item with a better and a worse planned item in its slot; two received items in one slot; missing slot; token slot from the sim import; `award_weight` with a shared order, a one-name order and no order; `shared` counts; old settings keys carried over; exports include one-name orders; items from both raids included and Barrow Deeps left out; a saved `raid` carried over.
- **Worker:** saving an order leaves `contested` alone; note saves with and without a stray `contested` field; settings validation for the new keys.
- **Web:** by hand, as in v1.
