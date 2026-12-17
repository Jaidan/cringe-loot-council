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
