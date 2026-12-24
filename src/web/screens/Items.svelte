<script lang="ts">
  import { inRaid } from '../../core/index';
  import { contestedScore, effectiveContested, needsDiscussion, wants } from '../../core/score';
  import { store } from '../lib/store.svelte';
  import ItemDrawer from './ItemDrawer.svelte';

  type Filter = 'all' | 'contested' | 'discussion' | 'undecided';
  let filter = $state<Filter>('all');
  let boss = $state('all');
  let q = $state('');

  const settings = $derived(store.snapshot!.settings);
  const rows = $derived.by(() => {
    const ix = store.ix!;
    return ix.snapshot.items.filter((i) => inRaid(ix, i)).map((item) => ({
      item,
      score: contestedScore(ix, item),
      want: wants(ix, item).length,
      contested: effectiveContested(ix, item),
      discussion: needsDiscussion(ix, item),
      undecided: (ix.decision(item.itemId)?.contested ?? 'auto') === 'auto',
    }));
  });
  const counts = $derived({
    contested: rows.filter((r) => r.contested).length,
    discussion: rows.filter((r) => r.discussion).length,
    undecided: rows.filter((r) => r.undecided).length,
  });
  const bosses = $derived([...new Set(rows.map((r) => r.item.boss))]);
  const visible = $derived(rows.filter((r) =>
    (filter === 'all' || (filter === 'contested' && r.contested) || (filter === 'discussion' && r.discussion) || (filter === 'undecided' && r.undecided)) &&
    (boss === 'all' || r.item.boss === boss) &&
    (!q || r.item.name.toLowerCase().includes(q.toLowerCase()))));
  const groups = $derived(bosses
    .map((b) => ({ boss: b, rows: visible.filter((r) => r.item.boss === b).sort((x, y) => y.score - x.score) }))
    .filter((g) => g.rows.length > 0));

  const barColor = (score: number) => (score >= settings.demandHigh ? 'var(--gold)' : score <= settings.demandLow ? 'var(--ok)' : 'var(--warn)');
  const barWidth = (score: number) => Math.min(100, (score / (settings.demandHigh * 2)) * 100);
  const slotText = (i: { slot: string | null; armorType: string | null }) => [i.slot, i.armorType].filter(Boolean).join(' · ') || '—';
  const toggle = (f: Filter) => (filter = filter === f ? 'all' : f);
</script>

<div class="layout">
  <main>
    <div class="kicker">{settings.raids.join(' + ')}{settings.raidGroupName ? ` · ${settings.raidGroupName}` : ''}</div>
    <h1 style="margin: 4px 0 16px">Items</h1>
    <div class="filters">
      <label class="muted">Boss
        <select bind:value={boss}><option value="all">All bosses</option>{#each bosses as b}<option value={b}>{b}</option>{/each}</select>
      </label>
      <button class="chip" aria-pressed={filter === 'contested'} onclick={() => toggle('contested')}>Contested · {counts.contested}</button>
      <button class="chip" aria-pressed={filter === 'discussion'} onclick={() => toggle('discussion')}>Needs discussion · {counts.discussion}</button>
      <button class="chip" aria-pressed={filter === 'undecided'} onclick={() => toggle('undecided')}>Undecided · {counts.undecided}</button>
      <input type="search" aria-label="Search items" placeholder="Search items" bind:value={q} class="search">
    </div>

    {#if groups.length === 0}
      <p class="muted">No items match. {rows.length === 0 ? 'Import the TMB loot table on the Imports tab.' : ''}</p>
    {/if}
    {#each groups as g (g.boss)}
      <h2 class="boss">{g.boss} <span class="muted">· {g.rows.length} drops</span></h2>
      <div class="tablebox">
        <table class="t">
          <thead><tr>
            <th scope="col" style="width:44%">Item</th><th scope="col" style="width:20%">Slot</th>
            <th scope="col" style="width:26%">Demand</th><th scope="col" style="width:10%">Want</th>
          </tr></thead>
          <tbody>
            {#each g.rows as r (r.item.itemId)}
              <tr class="clickable" class:selected={store.selectedItem === r.item.itemId} onclick={() => (store.selectedItem = r.item.itemId)}>
                <th scope="row">
                  <button class="linklike item-name" onclick={() => (store.selectedItem = r.item.itemId)}>{r.item.name}</button>
                  <a class="wh" href={`https://www.wowhead.com/forever/item=${r.item.itemId}`} target="_blank" rel="noopener" onclick={(e) => e.stopPropagation()} aria-label={`${r.item.name} on Wowhead`}>↗</a>
                </th>
                <td class="muted">{slotText(r.item)}</td>
                <td><div class="demand"><div class="bar"><span style={`width:${barWidth(r.score)}%;background:${barColor(r.score)}`}></span></div><span class="num">{r.score.toFixed(1)}</span></div></td>
                <td class="num">{r.want}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/each}
  </main>
  {#if store.selectedItem !== null && store.ix?.item(store.selectedItem)}
    <aside>{#key store.selectedItem}<ItemDrawer itemId={store.selectedItem} />{/key}</aside>
  {/if}
</div>

<style>
  .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 16px; }
  .filters label { display: flex; align-items: center; gap: 8px; }
  .search { margin-left: auto; min-width: 200px; }
  .boss { margin: 18px 0 6px; font-size: 16px; color: var(--ink-2); }
  .tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
  .demand { display: flex; align-items: center; gap: 8px; }
  .linklike { background: none; border: 0; padding: 0; font: inherit; cursor: pointer; text-align: left; }
  .wh { margin-left: 6px; text-decoration: none; font-size: 12px; }
</style>
