<script lang="ts">
  import { whatIf } from '../../core/fairness';
  import { nameKey } from '../../core/names';
  import { classEntry, classOf, expandEntry, groupsFromEntries, isClassEntry } from '../../core/positions';
  import { suggestOrder } from '../../core/suggest';
  import type { OrderGroups } from '../../core/types';
  import { effectivePositions, raiderState, rowPosition, sameOrder, shortDate } from '../lib/orderView';
  import { store } from '../lib/store.svelte';

  let { itemId }: { itemId: number } = $props();
  const ix = $derived(store.ix!);
  const officer = $derived(store.me.officer);
  const saved = $derived(groupsFromEntries(ix.orderOf(itemId)));
  let groups = $state<OrderGroups>([]);
  const start = () => (saved.length ? saved : suggestOrder(ix, itemId)).map((g) => [...g]);
  // Reset local edits only when this item's saved order changes or a write conflicted, never on unrelated reloads.
  let lastSaved: OrderGroups | null = null;
  let lastConflicts = -1;
  $effect(() => {
    const c = store.conflicts;
    if (lastSaved === null || c !== lastConflicts || !sameOrder(saved, lastSaved)) {
      groups = start();
      lastSaved = saved.map((g) => [...g]);
      lastConflicts = c;
    }
  });

  const isSuggestion = $derived(saved.length === 0 && groups.length > 0);
  const dirty = $derived(!sameOrder(groups, saved));
  // Effective positions: received and inactive raiders are skipped, then everyone is re-ranked.
  const positions = $derived(effectivePositions(ix, itemId, groups));
  const suggested = $derived(suggestOrder(ix, itemId));
  // Every raider removed from a suggestion: no Save (nothing to save), but Reset must stay available.
  const emptied = $derived(groups.length === 0 && !sameOrder(groups, suggested));
  const canReset = $derived(isSuggestion ? !sameOrder(groups, suggested) : dirty || emptied);
  const deltas = $derived(dirty ? whatIf(store.snapshot!, itemId, groups) : []);
  const average = $derived(store.report?.average ?? 0);
  const receivedOn = (n: string) => {
    const d = store.snapshot!.received.find((r) => r.itemId === itemId && nameKey(r.character) === nameKey(n))?.receivedAt;
    return d ? shortDate(d) : '';
  };
  const listed = $derived(new Set(groups.flat().map(nameKey)));
  const candidates = $derived(ix.activeChars.map((c) => c.name).filter((n) => !listed.has(nameKey(n))).sort());
  const classCandidates = $derived([...new Set(ix.activeChars.map((c) => c.class).filter(Boolean))]
    .filter((cls) => !listed.has(classEntry(cls))).sort());
  const plural = (cls: string) => cls.charAt(0).toUpperCase() + cls.slice(1) + (cls.endsWith('s') ? '' : 's');
  /** How a row entry reads: a raider's name, or "All Warriors" for a class entry. */
  const label = (n: string) => (isClassEntry(n) ? `All ${plural(classOf(n))}` : n);
  /** Class entry: how many of its raiders are still eligible here (active, not yet received). */
  const eligible = (n: string) => expandEntry(ix, n).filter((m) => !ix.hasReceived(m, itemId)).length;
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
  const reset = () => (groups = start());
  const clsOf = (n: string) => `cls-${isClassEntry(n) ? classOf(n) : ix.char(n)?.class ?? ''}`;
  const rowLabel = (g: string[]) => g.map(label).join(' and ');
</script>

<h3 style="margin:14px 0 8px">Loot order
  {#if isSuggestion}<span class="tag warn">Suggested, not saved</span>{:else if officer}<span class="muted" style="font-weight:500"> · drag to reorder</span>{/if}
</h3>

<ol class="order">
  {#each groups as g, i (g.join('|'))}
    <li draggable={officer} class:dragging={dragFrom === i}
        ondragstart={(e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', ''); }} ondragend={() => (dragFrom = null)}
        ondragover={(e) => officer && e.preventDefault()}
        ondrop={(e) => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); dragFrom = null; }}>
      {#if officer}<span class="grip" aria-hidden="true">⋮⋮</span>{/if}
      <span class="num pos">{rowPosition(ix, g, positions) ?? '–'}</span>
      <span class="names">
        {#each g as n, j (n)}
          {#if j > 0}<span class="muted small">tied</span>{/if}
          {@const state = isClassEntry(n) ? 'class' : raiderState(ix, itemId, n)}
          {#if state === 'class'}
            <span class={clsOf(n)} style="font-weight:600">{label(n)}</span><span class="muted small">{eligible(n)} eligible</span>
          {:else if state === 'received'}
            <s class="muted">{n}</s><span class="muted small">Received {receivedOn(n)}</span>
          {:else if state === 'inactive'}
            <span class="muted">{n}</span><span class="tag">Inactive</span>
          {:else}
            <span class={clsOf(n)} style="font-weight:600">{n}</span>
          {/if}
          {#if officer}<button class="x" aria-label={`Remove ${label(n)}`} onclick={() => remove(n)}>×</button>{/if}
        {/each}
      </span>
      {#if officer}
        <span class="ctl">
          <button aria-label={`Move ${rowLabel(g)} up`} onclick={() => move(i, i - 1)} disabled={i === 0}>↑</button>
          <button aria-label={`Move ${rowLabel(g)} down`} onclick={() => move(i, i + 1)} disabled={i === groups.length - 1}>↓</button>
          <button aria-label={`Tie ${rowLabel(g)} with the row above`} onclick={() => tieWithAbove(i)} disabled={i === 0}>Tie ↑</button>
          {#if g.length > 1}<button aria-label={`Untie ${label(g[g.length - 1]!)} from ${rowLabel(g.slice(0, -1))}`} onclick={() => untie(i)}>Untie</button>{/if}
        </span>
      {/if}
    </li>
  {/each}
</ol>

{#if officer}
  <div class="add">
    <select bind:value={addName} aria-label="Add raider or class"><option value="">Add raider or class…</option>
      {#if classCandidates.length}<optgroup label="Whole class">{#each classCandidates as cls}<option value={classEntry(cls)}>All {plural(cls)}</option>{/each}</optgroup>{/if}
      <optgroup label="Raiders">{#each candidates as n}<option value={n}>{n}</option>{/each}</optgroup>
    </select>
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

{#if officer && (dirty || isSuggestion || emptied)}
  <div class="actions">
    {#if dirty || isSuggestion}<button class="btn" onclick={() => store.saveOrder(itemId, groups)}>Save order</button>{/if}
    {#if canReset}<button class="btn ghost" onclick={reset}>Reset</button>{/if}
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
