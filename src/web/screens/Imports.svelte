<script lang="ts">
  import { KNOWN_SLOTS } from '../../core/slots';
  import { api, type ImportKind, type ImportResult } from '../lib/api';
  import { store } from '../lib/store.svelte';

  type Card = { kind: ImportKind; text: string; filename: string; preview: ImportResult | null; error: string | null; busy: boolean };
  const blank = (kind: ImportKind): Card => ({ kind, text: '', filename: '', preview: null, error: null, busy: false });
  let cards = $state<Record<string, Card>>({ loot: blank('loot-csv'), chars: blank('tmb-characters'), sims: blank('lyporp-fetch') });
  const MAX_ERRORS = 20;
  const officer = $derived(store.me.officer);
  const group = $derived(store.snapshot!.settings.raidGroupName);

  async function pick(key: string, kind: ImportKind, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    input.value = ''; // so picking the same file again fires change
    cards[key] = { ...blank(kind), text: await f.text(), filename: f.name };
    await preview(key);
  }
  async function preview(key: string) {
    const c = cards[key]!;
    c.busy = true; c.error = null; c.preview = null;
    try { c.preview = await api.importPreview(c.kind, c.text, c.filename); } catch (e) { c.error = (e as Error).message; }
    c.busy = false;
  }
  async function apply(key: string) {
    const c = cards[key]!;
    c.busy = true; c.error = null;
    try {
      const r = await api.importApply(c.kind, c.text, c.filename);
      store.say(`Imported: ${r.summary[0]}`);
    } catch (e) { c.error = (e as Error).message; c.busy = false; return; }
    cards[key] = blank(c.kind);
    try { await store.load(); } catch (e) { store.say(`Imported, but reloading failed: ${(e as Error).message}`); }
  }
  async function fetchSims() { cards.sims = { ...blank('lyporp-fetch') }; await preview('sims'); }

  let item = $state({ itemId: '', name: '', boss: '', slot: '', armorType: '' });
  const raids = $derived(store.snapshot!.settings.raids);
  let itemRaid = $state(store.snapshot!.settings.raids[0]!);
  const raidOptions = $derived([...new Set([...raids, itemRaid])]);
  function prefillItem() {
    const found = store.snapshot?.items.find((i) => i.itemId === Number(item.itemId));
    if (found) {
      itemRaid = found.raid;
      item = { itemId: item.itemId, name: found.name, boss: found.boss, slot: found.slot ?? '', armorType: found.armorType ?? '' };
    }
  }
  async function saveItem(e: SubmitEvent) {
    e.preventDefault();
    try {
      await api.saveItem({ itemId: Number(item.itemId), name: item.name, boss: item.boss, raid: itemRaid, slot: item.slot || null, armorType: item.armorType || null });
      store.say(`Saved ${item.name}`);
      item = { itemId: '', name: '', boss: '', slot: '', armorType: '' };
      itemRaid = raids[0]!;
      await store.load();
    } catch (err) { store.say((err as Error).message); }
  }
</script>

{#snippet result(key: string)}
  {@const c = cards[key]!}
  {#if c.busy}<p class="muted">Working…</p>{/if}
  {#if c.error}<p class="tag warn">{c.error}</p>{/if}
  {#if c.preview}
    <ul class="summary">{#each c.preview.summary as line}<li>{line}</li>{/each}</ul>
    {#if c.preview.errors.length}<details><summary class="tag todo">{c.preview.errors.length} rows could not be read</summary><ul>{#each c.preview.errors.slice(0, MAX_ERRORS) as e}<li class="muted">{e}</li>{/each}{#if c.preview.errors.length > MAX_ERRORS}<li class="muted">…and {c.preview.errors.length - MAX_ERRORS} more</li>{/if}</ul></details>{/if}
    <button class="btn" disabled={c.busy} onclick={() => apply(key)}>Apply</button>
  {/if}
{/snippet}

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Imports</h1>
  {#if !officer}<p class="muted">Sign in as an officer to import.</p>{:else}
  <div class="cards">
    <section class="panel">
      <h2>TMB loot table</h2>
      <p class="muted">Download from <a href="https://thatsmybis.com/loot/table/forever/csv" target="_blank" rel="noopener">thatsmybis.com/loot/table/forever/csv</a>. Hand-edited items are never overwritten.</p>
      <input type="file" accept=".csv,text/csv" onchange={(e) => pick('loot', 'loot-csv', e)}>
      {@render result('loot')}
    </section>
    <section class="panel">
      <h2>TMB characters, wishlists and loot</h2>
      <p class="muted">In TMB: Guild → Exports → "Giant JSON blob" (characters-with-items JSON). Importing group: <strong>{group || 'every group'}</strong>.</p>
      {#if !group}<p class="tag warn">Set the raid group name in Settings first, or every non-alt in the guild is imported.</p>{/if}
      <input type="file" accept=".json,application/json" onchange={(e) => pick('chars', 'tmb-characters', e)}>
      {@render result('chars')}
    </section>
    <section class="panel">
      <h2>Lyporp loot sims</h2>
      <p class="muted">Reads all 21 spec pages from the loot-sims site, or a JSON export if Lyporp provides one.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn ghost" onclick={fetchSims}>Fetch from the loot-sims site</button>
        <input type="file" accept=".json,application/json" onchange={(e) => pick('sims', 'lyporp-json', e)}>
      </div>
      {@render result('sims')}
    </section>
    <section class="panel">
      <h2>Add or fix an item</h2>
      <form class="itemform" onsubmit={saveItem}>
        <label>Item id<input required inputmode="numeric" pattern="[0-9]+" bind:value={item.itemId} oninput={prefillItem}></label>
        <label>Name<input required bind:value={item.name}></label>
        <label>Boss<input required bind:value={item.boss}></label>
        <label>Raid<select bind:value={itemRaid}>{#each raidOptions as r}<option value={r}>{r}</option>{/each}</select></label>
        <label>Slot<input bind:value={item.slot} list="known-slots" placeholder="pick from the list"></label>
        <datalist id="known-slots">{#each KNOWN_SLOTS as s}<option value={s}></option>{/each}</datalist>
        <label>Armor<input bind:value={item.armorType} placeholder="e.g. plate"></label>
        <button class="btn">Save item</button>
      </form>
    </section>
  </div>
  {/if}
</main></div>

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  .cards section { display: flex; flex-direction: column; gap: 10px; }
  .summary { margin: 0; padding-left: 18px; }
  .itemform { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; align-items: end; }
  .itemform label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
</style>
