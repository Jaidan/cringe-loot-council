<script lang="ts">
  import { orderedWithoutSlot } from '../../core/fairness';
  import { store } from '../lib/store.svelte';

  const report = $derived(store.report!);
  const ix = $derived(store.ix!);
  const settings = $derived(store.snapshot!.settings);
  const noSlot = $derived(orderedWithoutSlot(ix));
  const open = (id: number) => { store.selectedItem = id; location.hash = '#/items'; };
  const max = $derived(Math.max(0.0001, ...report.raiders.map((r) => r.score)));
  let selected = $state<string | null>(null);
  const sel = $derived(report.raiders.find((r) => r.name === selected) ?? null);
  const ahead = $derived(new Set(report.ahead));
  const behind = $derived(new Set(report.behind));
  const tone = (n: string) => (ahead.has(n) ? 'var(--warn)' : behind.has(n) ? 'var(--todo)' : 'var(--gold)');

  const pick = (x: typeof settings) => ({ pos1: x.pos1, pos2: x.pos2, pos3: x.pos3, posRest: x.posRest });
  let w = $state(pick(store.snapshot!.settings));
  // Reset only when the saved weights change or a write conflicted, never on a reload after a failed save.
  let lastJson = JSON.stringify(pick(store.snapshot!.settings));
  let lastConflicts = store.conflicts;
  $effect(() => {
    const j = JSON.stringify(pick(settings)), c = store.conflicts;
    if (j !== lastJson || c !== lastConflicts) { w = pick(settings); lastJson = j; lastConflicts = c; }
  });
  const weightsInvalid = $derived(!Object.values(w).every((v) => Number.isFinite(v)));
  const weightsDirty = $derived(w.pos1 !== settings.pos1 || w.pos2 !== settings.pos2 || w.pos3 !== settings.pos3 || w.posRest !== settings.posRest);
</script>

<div class="layout">
  <main>
    <div class="kicker">{settings.raids.join(' + ')} · {ix.activeChars.length} raiders</div>
    <h1 style="margin:4px 0 16px">Fairness</h1>
    <div class="tiles">
      <div class="panel"><div class="kicker">Roster average</div><div class="num big" style="color:var(--gold)">{report.average.toFixed(2)}</div></div>
      <div class="panel"><div class="kicker">Well ahead (over {settings.aheadAt}× avg)</div><div class="num big" style="color:var(--warn)">{report.ahead.length}</div></div>
      <div class="panel"><div class="kicker">Well behind (under {settings.behindAt}× avg)</div><div class="num big" style="color:var(--todo)">{report.behind.length}</div></div>
    </div>
    {#if noSlot.length}
      <p class="muted" style="font-size:13px"><span class="tag warn">No slot</span> {noSlot.length} {noSlot.length === 1 ? 'item counts' : 'items count'} separately until {noSlot.length === 1 ? 'its slot is' : 'their slots are'} known:
        {#each noSlot as it, i (it.itemId)}{i ? ', ' : ' '}<button class="linklike item-name" onclick={() => open(it.itemId)}>{it.name}</button>{/each}.
        {#if store.me.officer}Fetch the sims on the Imports tab first, then fill in any that are left by hand there.{/if}
      </p>
    {/if}
    <div class="tablebox">
      <table class="t">
        <thead><tr>
          <th scope="col" style="width:20%">Raider</th><th scope="col" style="width:27%">Score vs average</th>
          <th scope="col" style="width:8%">#1</th><th scope="col" style="width:8%">#2</th><th scope="col" style="width:10%">Top 3</th><th scope="col" style="width:9%">Shared</th>
          <th scope="col" style="width:8%">Wants</th><th scope="col" style="width:10%">Received</th>
        </tr></thead>
        <tbody>
          {#each report.raiders as r (r.name)}
            <tr class="clickable" class:selected={selected === r.name} onclick={() => (selected = r.name)}>
              <th scope="row"><button class={`linklike cls-${ix.char(r.name)?.class ?? ''}`} onclick={() => (selected = r.name)}>{r.name}</button></th>
              <td><div class="scorecell">
                <div class="bar"><span style={`width:${(r.score / max) * 100}%;background:${tone(r.name)}`}></span><i class="avg" style={`left:${(report.average / max) * 100}%`}></i></div>
                <span class="num" style={`color:${tone(r.name)}`}>{r.score.toFixed(2)}</span>
              </div></td>
              <td class="num">{r.firsts}</td><td class="num">{r.seconds}</td><td class="num">{r.top3}</td><td class="num">{r.shared}</td><td class="num">{r.wants}</td><td class="num">{r.received}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="muted" style="font-size:13px">The light tick on each bar is the roster average. Shared is the number of loot orders with at least one other raider. Each gear slot counts once.</p>
  </main>

  <aside>
    {#if sel}
      <section class="panel">
        <div class="kicker">Selected{ahead.has(sel.name) ? ' · ahead' : behind.has(sel.name) ? ' · behind' : ''}</div>
        <h2 class={`cls-${ix.char(sel.name)?.class ?? ''}`} style="font-size:22px;margin:4px 0 12px">{sel.name}</h2>
        <p class="muted" style="font-size:14px">Wants {sel.wants} items · on {sel.positions.length} loot orders, {sel.shared} shared · received {sel.received}.</p>
        <ul class="positions">
          {#each [...sel.positions].sort((a, b) => b.value - a.value) as p (p.itemId)}
            <li class:off={!p.counted}>
              <button class="linklike item-name" onclick={() => open(p.itemId)}>{ix.item(p.itemId)?.name}</button>
              <span class="muted">#{p.position}{p.tieSize > 1 ? ' tied' : ''} · <span class="num">{p.value.toFixed(2)}</span>{#if !p.counted}{' · same slot'}{/if}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    <section class="panel" style="margin-top:16px">
      <h3 style="margin-bottom:10px">Position weights <span class="muted" style="font-weight:500">· tunable</span></h3>
      <div class="weights">
        <label>#1<input type="number" step="any" min="0" bind:value={w.pos1} disabled={!store.me.officer} aria-invalid={!Number.isFinite(w.pos1)}></label>
        <label>#2<input type="number" step="any" min="0" bind:value={w.pos2} disabled={!store.me.officer} aria-invalid={!Number.isFinite(w.pos2)}></label>
        <label>#3<input type="number" step="any" min="0" bind:value={w.pos3} disabled={!store.me.officer} aria-invalid={!Number.isFinite(w.pos3)}></label>
        <label>#4+<input type="number" step="any" min="0" bind:value={w.posRest} disabled={!store.me.officer} aria-invalid={!Number.isFinite(w.posRest)}></label>
      </div>
      {#if store.me.officer && weightsDirty}<button class="btn" style="margin-top:10px" disabled={weightsInvalid} onclick={() => store.saveSettings(w)}>Save weights</button>{#if weightsInvalid}<span class="tag warn" role="alert" style="margin-left:8px">Enter a number in every weight</span>{/if}{/if}
    </section>
  </aside>
</div>

<style>
  .tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
  .big { font-size: 26px; margin-top: 4px; }
  .tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
  .scorecell { display: flex; align-items: center; gap: 8px; }
  .scorecell .bar { height: 8px; } .scorecell .bar > span { height: 8px; }
  .avg { position: absolute; top: -4px; width: 2px; height: 16px; background: var(--ink); }
  .linklike { background: none; border: 0; padding: 0; font: inherit; font-weight: 600; cursor: pointer; text-align: left; }
  .positions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .positions li { display: flex; gap: 8px; justify-content: space-between; }
  .positions li.off .item-name { color: var(--ink-3); }
  .weights { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .weights label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
  .weights input { width: 100%; font-family: var(--font-num); }
  .weights input[aria-invalid="true"] { border-color: var(--warn); }
  @media (max-width: 640px) { .tiles { grid-template-columns: 1fr; } }
</style>
