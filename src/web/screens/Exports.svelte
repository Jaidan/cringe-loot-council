<script lang="ts">
  import type { ChecklistItem, ChecklistStep } from '../../core/export/tmbChecklist';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';

  let gargul = $state(''), checklist = $state<ChecklistItem[]>([]);
  // A counter keeps an older response from overwriting a newer one.
  let req = 0;
  async function refresh() {
    const mine = ++req;
    const [g, c] = await Promise.all([api.gargul(), api.checklist()]);
    if (mine === req) { gargul = g; checklist = c; }
  }
  // Runs on mount and again whenever the snapshot reloads (after any write).
  $effect(() => { void store.snapshot; refresh().catch((e) => store.say(e instanceof Error ? e.message : 'Could not load exports')); });

  async function copy() {
    try { await navigator.clipboard.writeText(gargul); store.say('Copied. In game: /gl tmb, paste, Import.'); } catch { store.say('Could not copy. Select the text and copy it by hand.'); }
  }
  async function tick(it: ChecklistItem, s: ChecklistStep, el: HTMLInputElement) {
    const ticked = el.checked;
    try {
      await api.tick({ itemId: it.itemId, kind: s.kind, character: s.character, targetPosition: s.to, ticked });
      await refresh();
    } catch (e) { el.checked = !ticked; store.say(e instanceof Error ? e.message : 'Could not save tick'); await refresh().catch(() => {}); }
  }
  const describe = (s: ChecklistStep) =>
    s.kind === 'add' ? `Add ${s.character} at #${s.to}` : s.kind === 'move' ? `Move ${s.character} from #${s.from} to #${s.to}` : `Remove ${s.character} (was #${s.from})`;
  const remaining = $derived(checklist.reduce((n, i) => n + i.steps.filter((s) => !s.ticked).length, 0));
</script>

<div class="layout"><main>
  <h1 style="margin:4px 0 16px">Exports</h1>
  <section class="panel" style="margin-bottom:16px">
    <h2>Gargul</h2>
    <p class="muted">Every saved loot order, received raiders left out. In game: <code>/gl tmb</code>, paste, Import.</p>
    <textarea readonly rows="8" style="width:100%;font-family:var(--font-num)" aria-label="Gargul import text">{gargul}</textarea>
    <button class="btn" onclick={copy} disabled={!gargul}>Copy</button>
  </section>
  <section class="panel" style="margin-bottom:16px">
    <h2>Spreadsheet</h2>
    <p><a href={api.exportUrl('items.csv')}>items.csv</a> (every drop, with the number of names on its order) · <a href={api.exportUrl('priority.csv')}>priority.csv</a> (loot orders)</p>
  </section>
  <section class="panel">
    <h2>TMB checklist <span class="muted" style="font-weight:500">· {remaining} steps left</span></h2>
    <p class="muted">Make these changes to the prios in TMB. The list clears after the next TMB characters import confirms them.</p>
    {#if checklist.length === 0}<p class="muted">TMB matches the loot orders.</p>{/if}
    {#each checklist as it (it.itemId)}
      <h3 class="item-name" style="margin:12px 0 6px">{it.name}</h3>
      <ul class="steps">
        {#each it.steps as s}
          <li><label><input type="checkbox" checked={s.ticked} disabled={!store.me.officer} onchange={(e) => tick(it, s, e.currentTarget as HTMLInputElement)}> <span class:done={s.ticked}>{describe(s)}</span></label></li>
        {/each}
      </ul>
    {/each}
  </section>
</main></div>

<style>
  .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .done { text-decoration: line-through; color: var(--ink-3); }
</style>
