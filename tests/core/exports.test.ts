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
    orders: [...entriesFromGroups(20, [['A'], ['B', 'C'], ['D']]), ...entriesFromGroups(10, [['D'], ['C']]), ...entriesFromGroups(30, [['A']])],
    ...extra,
  });
}

describe('raid scoping', () => {
  const other = () => base({
    items: [...base().items, item(40, 'Onyxia Cloak', { raid: 'Onyxia' })],
    orders: [...base().orders, ...entriesFromGroups(40, [['A'], ['B']])],
    tmbPrios: [{ itemId: 40, character: 'C', rank: 1, isReceived: false }],
  });
  test('gargul excludes other raids', () => {
    expect(gargulExport(buildIndex(other()))).toBe(gargulExport(buildIndex(base())));
    expect(gargulExport(buildIndex(other()))).not.toContain('40,');
  });
  test('a TMB prio on another raid item produces no checklist step', () => {
    expect(tmbChecklist(buildIndex(other())).some((i) => i.itemId === 40)).toBe(false);
  });
});

describe('gargul', () => {
  test('lines per ordered item, ties with |, received skipped', () => {
    const out = gargulExport(buildIndex(base({ received: [{ character: 'D', itemId: 10, receivedAt: '2026-12-12', awardWeight: 1 }] })));
    expect(out).toBe('10,C\n20,A,B|C,D\n30,A\n');
    expect(out.split('\n')[0]).toMatch(/^[0-9]+,/);
  });
  test("includes Onyxia's Lair orders", () => {
    const s = base({
      items: [...base().items, item(60, 'Onyxia Cloak', { raid: "Onyxia's Lair" })],
      orders: [...base().orders, ...entriesFromGroups(60, [['A'], ['B']])],
    });
    expect(gargulExport(buildIndex(s))).toBe('10,D,C\n20,A,B|C,D\n30,A\n60,A,B\n');
  });
});

describe('tmb checklist', () => {
  test('add, move, remove, ignoring TMB-received prios', () => {
    const s = base({
      items: [...base().items, item(50, 'No Order')],
      tmbPrios: [
        { itemId: 20, character: 'A', rank: 1, isReceived: false },
        { itemId: 20, character: 'B', rank: 3, isReceived: false },
        { itemId: 20, character: 'Zed', rank: 4, isReceived: false },
        { itemId: 20, character: 'D', rank: 9, isReceived: true },
        { itemId: 30, character: 'C', rank: 2, isReceived: false },
        { itemId: 50, character: 'A', rank: 1, isReceived: false },
      ],
      ticks: [{ itemId: 20, kind: 'move', character: 'B', targetPosition: 2 }],
    });
    const list = tmbChecklist(buildIndex(s));
    const steps = list.flatMap((g) => g.steps.map((x) => `${g.itemId}:${x.kind}:${x.character}:${x.from ?? '-'}>${x.to ?? '-'}:${x.ticked}`));
    expect(steps).toEqual([
      '10:add:D:->1:false', '10:add:C:->2:false',
      '20:move:B:3>2:true', '20:add:C:->2:false', '20:add:D:->4:false', '20:remove:Zed:4>-:false',
      '30:add:A:->1:false', '30:remove:C:2>-:false',
      '50:remove:A:1>-:false',
    ]);
  });
});

describe('sheet csv', () => {
  test('items and priority files', () => {
    const ix = buildIndex(base());
    expect(parseCsv(itemsCsv(ix))).toEqual([['Boss', 'Item', 'Names'], ['Bandalar', 'Dreampiercer', '2'], ['Bandalar', 'Quiet Ring', '1'], ['Bandalar', 'Seed of Eternity', '4']]);
    expect(parseCsv(priorityCsv(ix))).toEqual([['Item', 'Order'], ['Dreampiercer', 'D', 'C'], ['Quiet Ring', 'A'], ['Seed of Eternity', 'A', 'B|C', 'D']]);
  });
});
