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
  // Only follow the saved note when it changes (or after a conflict), not on every reload, so typing is never overwritten.
  let lastSavedNote: string | null = null;
  let lastConflicts = -1;
  $effect(() => {
    const saved = decision?.note ?? '';
    const c = store.conflicts;
    if (saved !== lastSavedNote || c !== lastConflicts) { note = saved; lastSavedNote = saved; lastConflicts = c; }
  });

  const LABEL = { need: 'Need', if_free: 'If free', pass: 'Pass' } as const;
  const OPTIONS: [Contested, string][] = [['yes', 'Contested'], ['no', 'Not contested'], ['auto', 'Auto']];
  const setContested = (c: Contested) => store.saveDecision(itemId, { contested: c });
  const saveNote = () => { if ((decision?.note ?? '') !== note) store.saveDecision(itemId, { note: note || null }); };
  const header = $derived([item.boss, [item.slot, item.armorType].filter(Boolean).join(' · '), item.ilvl ? `ilvl ${item.ilvl}` : ''].filter(Boolean).join(' · '));
</script>

<section class="panel drawer">
  <div class="kicker">{header}</div>
  <h2 class="item-name" style="font-size:22px;margin:4px 0 12px">{item.name}</h2>
  {#if item.tokenFor?.length}<p class="muted small">Tier token: demand includes {item.tokenFor.length} class pieces.</p>{/if}

  {#if store.me.officer}
    <div class="seg" role="group" aria-label="Contested">
      {#each OPTIONS as [value, label] (value)}
        <button aria-pressed={contested === value} onclick={() => setContested(value)}>{label}</button>
      {/each}
    </div>
  {:else}
    <p><span class="tag" class:gold={isContested}>{isContested ? 'Contested' : 'Not contested'}</span></p>
  {/if}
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
