import { inRaid, type Index } from '../index';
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
    if (!inRaid(ix, it)) continue; // other raids' TMB prios belong to other groups: never touch them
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
