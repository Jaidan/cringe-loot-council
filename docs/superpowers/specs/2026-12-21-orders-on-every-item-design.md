# Loot orders on every item, fairness by rivals: design

Date: 2026-12-21
Status: direction agreed after the first loot pass, pending written-spec review
Changes: `2026-12-16-loot-council-design.md`. Where the two differ, this one wins.

## Why

In the first loot pass, officers could only set a loot order on an item marked contested, so they marked nearly every item. Fairness then counted all of them: 59 of the 90 saved orders have one or two names, and they produced about 30% of all fairness points (estimated by counting every listed name as full demand). The contention weight also came from sims and wishlists, not from the order the council saved, so it could miss healers, who have no sims.

## Decisions

| Topic | Decision |
|---|---|
| Contested | Removed as a concept: no toggle, no auto suggestion, no filter, no effect on orders, exports or fairness. |
| Loot order | Every item has the order editor (add, reorder, tie, save). |
| Fairness | Every saved order counts, weighted by how many rivals each raider has on it. |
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

Replaying the first pass (position weights at defaults, nothing received) gives a roster average of 5.61, with Thirty Rack well ahead at 1.72× and Erboda Everforge well behind at 0.47×. Everyone else is inside the thresholds.

## Orders and exports

- Saving an order no longer touches `decisions.contested`.
- Gargul, `priority.csv` and the TMB checklist cover every item in the raid with a non-empty effective order.
- The TMB checklist gives remove steps for an item's TMB prios when the tool has no order for it, as it does today for uncontested items.
- `items.csv` keeps one row per drop, with columns `Boss,Item,Names`. `Names` is the number of names on the effective order and replaces `Highly Contested`.

## Screens

- **Items table:** keeps Item, Slot, Demand and Want. A new Order column shows the number of names on the effective saved order, or a dash if no order is saved. A saved order whose raiders have all received the item or gone inactive shows 0.
- **Items filters:** the Contested and Undecided chips are replaced by one "No loot order" chip, for items with no saved order. Needs discussion, boss and search stay.
- **Item drawer:** the contested toggle, tag and auto-suggestion text go. The order editor always shows. If there is no saved order and nobody has demand, the list is empty and officers can add raiders. Visitors see saved orders only, never suggestions; with none saved they see "No loot order yet." An unsaved list is tagged "Suggested, not saved" only while it matches the suggestion, otherwise "Not saved".
- **Fairness:** a Shared column shows `shared`, so a low score can be read as "little competition" when that is the reason. The raider panel text drops the word contested.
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

```sql
SELECT i.item_id, i.name, d.contested, o.position, o.character
FROM decisions d JOIN items i ON i.item_id = d.item_id JOIN loot_order o ON o.item_id = d.item_id
WHERE d.contested <> 'yes' ORDER BY i.name, o.position;
```

## Testing

- **Core:** the weight for 1, 2, 3 and 9 names; ties count as separate names; received and inactive raiders are not rivals; what-if when a name is added; the first-pass list as a fixture (all 90 items in the configured raid, the 20 named raiders active), checked against the replay figures above; `award_weight` with a shared order, a one-name order and no order; `shared` counts; old settings keys carried over; exports include one-name orders.
- **Worker:** saving an order leaves `contested` alone; note saves with and without a stray `contested` field; settings validation for the new keys.
- **Web:** by hand, as in v1.
