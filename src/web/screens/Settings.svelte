<script lang="ts">
  import { DEFAULT_SETTINGS } from '../../core/settings';
  import type { Settings } from '../../core/types';
  import { store } from '../lib/store.svelte';

  type Key = keyof Settings;
  const GROUPS: { title: string; fields: [Key, string][] }[] = [
    { title: 'Raid', fields: [['raidGroupName', 'TMB raid group to import']] },
    { title: 'Demand', fields: [['simNeed', 'Sim: Need'], ['simIfFree', 'Sim: If free'], ['wlTop', 'Wishlist rank 1-3'], ['wlMid', 'Wishlist rank 4-10'], ['wlLow', 'Wishlist rank 11+'], ['wlOffspec', 'Wishlist off-spec']] },
    { title: 'Demand bar', fields: [['demandHigh', 'High demand at or above'], ['demandLow', 'Low demand at or below']] },
    { title: 'Fairness', fields: [['weightCap', 'Contention weight cap'], ['weightFloor', 'Contention weight floor'], ['pos1', 'Position #1'], ['pos2', 'Position #2'], ['pos3', 'Position #3'], ['posRest', 'Position #4 and lower'], ['aheadAt', 'Well ahead above (× average)'], ['behindAt', 'Well behind below (× average)']] },
  ];

  // The Worker rejects negatives, and demandHigh / weightCap at or below 0.
  const MIN_OF: Partial<Record<Key, number>> = { demandHigh: 0.01, weightCap: 0.01 };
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
  const changed = $derived(Object.fromEntries((Object.keys(form) as Key[]).filter((k) => JSON.stringify(form[k]) !== JSON.stringify(current[k])).map((k) => [k, form[k]])) as Partial<Settings>);
  const officer = $derived(store.me.officer);
  const raidOptions = $derived([...new Set([...store.snapshot!.items.map((i) => i.raid), ...current.raids, ...DEFAULT_SETTINGS.raids, ...form.raids])].sort());
  const toggleRaid = (r: string) => (form.raids = form.raids.includes(r) ? form.raids.filter((x) => x !== r) : [...form.raids, r].sort());
</script>

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Settings</h1>
  {#each GROUPS as g}
    <section class="panel" style="margin-bottom:16px">
      <h2 style="margin-bottom:12px">{g.title}</h2>
      {#if g.title === 'Raid'}
        <fieldset class="raids">
          <legend>Raids that count</legend>
          {#each raidOptions as r (r)}
            <label class="check"><input type="checkbox" checked={form.raids.includes(r)} disabled={!officer} onchange={() => toggleRaid(r)}> {r}</label>
          {/each}
          {#if form.raids.length === 0}<span class="tag warn" role="alert">Tick at least one raid</span>{/if}
        </fieldset>
      {/if}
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
      <button class="btn" disabled={Object.keys(changed).length === 0 || invalid.length > 0 || form.raids.length === 0} onclick={() => store.saveSettings(changed)}>Save settings</button>
      <button class="btn ghost" onclick={() => (form = { ...DEFAULT_SETTINGS, raids: [...DEFAULT_SETTINGS.raids] })}>Reset to defaults</button>
      {#if invalid.length}<span class="tag warn" role="alert">Enter a number in every highlighted field</span>{/if}
    </div>
  {/if}
</main></div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ink-2); }
  input[aria-invalid="true"] { border-color: var(--warn); }
  .hint { font-size: 12px; }
  .raids { border: 0; padding: 0; margin: 0 0 12px; display: flex; flex-wrap: wrap; gap: 14px; align-items: center; font-size: 13px; color: var(--ink-2); }
  .check { flex-direction: row; align-items: center; }
</style>
