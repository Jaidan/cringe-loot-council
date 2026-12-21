<script lang="ts">
  import { DEFAULT_SETTINGS } from '../../core/settings';
  import type { Settings } from '../../core/types';
  import { store } from '../lib/store.svelte';

  type Key = keyof Settings;
  const GROUPS: { title: string; fields: [Key, string][] }[] = [
    { title: 'Raid', fields: [['raid', 'Raid(s) as named in the TMB loot table, comma-separated'], ['raidGroupName', 'TMB raid group to import']] },
    { title: 'Demand', fields: [['simNeed', 'Sim: Need'], ['simIfFree', 'Sim: If free'], ['wlTop', 'Wishlist rank 1-3'], ['wlMid', 'Wishlist rank 4-10'], ['wlLow', 'Wishlist rank 11+'], ['wlOffspec', 'Wishlist off-spec']] },
    { title: 'Contested', fields: [['contestedAt', 'Suggest contested at or above'], ['uncontestedAt', 'Suggest not contested at or below']] },
    { title: 'Fairness', fields: [['weightCap', 'Contention weight cap'], ['weightFloor', 'Contention weight floor'], ['pos1', 'Position #1'], ['pos2', 'Position #2'], ['pos3', 'Position #3'], ['posRest', 'Position #4 and lower'], ['aheadAt', 'Well ahead above (× average)'], ['behindAt', 'Well behind below (× average)']] },
  ];

  // The Worker rejects negatives, and contestedAt / weightCap at or below 0.
  const MIN_OF: Partial<Record<Key, number>> = { contestedAt: 0.01, weightCap: 0.01 };
  const current = $derived(store.snapshot!.settings);
  let form = $state<Settings>({ ...store.snapshot!.settings });
  // Reset the form only when the saved values change or a write conflicted, never on a reload after a failed save.
  let lastJson = JSON.stringify(store.snapshot!.settings);
  let lastConflicts = store.conflicts;
  $effect(() => {
    const j = JSON.stringify(current), c = store.conflicts;
    if (j !== lastJson || c !== lastConflicts) { form = { ...current }; lastJson = j; lastConflicts = c; }
  });
  // A cleared number input binds null; the Worker would reject it, so block Save instead.
  const invalid = $derived((Object.keys(DEFAULT_SETTINGS) as Key[]).filter((k) => typeof DEFAULT_SETTINGS[k] === 'number' && !Number.isFinite(form[k])));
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
              <input type="number" step="any" min={MIN_OF[key] ?? 0} bind:value={form[key] as number} disabled={!officer} aria-invalid={invalid.includes(key)}>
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
      <button class="btn" disabled={Object.keys(changed).length === 0 || invalid.length > 0} onclick={() => store.saveSettings(changed)}>Save settings</button>
      <button class="btn ghost" onclick={() => (form = { ...DEFAULT_SETTINGS })}>Reset to defaults</button>
      {#if invalid.length}<span class="tag warn" role="alert">Enter a number in every highlighted field</span>{/if}
    </div>
  {/if}
</main></div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ink-2); }
  input[aria-invalid="true"] { border-color: var(--warn); }
  .hint { font-size: 12px; }
</style>
