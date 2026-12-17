<script lang="ts">
  import { nameKey } from '../../core/names';
  import { SIM_PROFILES } from '../../core/specMap';
  import { store } from '../lib/store.svelte';

  const snap = $derived(store.snapshot!);
  const wishers = $derived(new Set(snap.wishlist.map((w) => nameKey(w.character))));
  const chars = $derived([...snap.characters].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)));
  const officer = $derived(store.me.officer);
</script>

<div class="layout"><main>
  <div class="kicker">{snap.characters.filter((c) => c.active).length} active raiders</div>
  <h1 style="margin:4px 0 16px">Roster</h1>
  <div class="tablebox">
    <table class="t">
      <thead><tr>
        <th scope="col" style="width:22%">Raider</th><th scope="col" style="width:14%">Class</th><th scope="col" style="width:16%">TMB spec</th>
        <th scope="col" style="width:26%">Sim profile</th><th scope="col" style="width:8%">Active</th><th scope="col" style="width:14%">Scoring</th>
      </tr></thead>
      <tbody>
        {#each chars as c (c.name)}
          <tr style={c.active ? '' : 'opacity:.6'}>
            <th scope="row" class={`cls-${c.class}`} style="font-weight:600">{c.name}</th>
            <td>{c.class}</td>
            <td class="muted">{c.tmbSpec ?? '—'}</td>
            <td>
              <select aria-label={`Sim profile for ${c.name}`} disabled={!officer} value={c.simProfile ?? ''}
                onchange={async (e) => { const el = e.currentTarget as HTMLSelectElement; if (!(await store.saveCharacter(c.name, { simProfile: el.value || null }))) el.value = c.simProfile ?? ''; }}>
                <option value="">None (healer / not simmed)</option>
                {#each SIM_PROFILES as p}<option value={p}>{p}</option>{/each}
              </select>
            </td>
            <td><input type="checkbox" aria-label={`${c.name} active`} checked={c.active} disabled={!officer}
              onchange={async (e) => { const el = e.currentTarget as HTMLInputElement; if (!(await store.saveCharacter(c.name, { active: el.checked }))) el.checked = c.active; }}></td>
            <td>
              {#if !c.simProfile && !wishers.has(nameKey(c.name))}<span class="tag warn">Can't be scored</span>
              {:else if !c.simProfile}<span class="tag todo">Wishlist only</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if snap.characters.length === 0}<p class="muted">No raiders yet. Import TMB's characters-with-items JSON on the Imports tab.</p>{/if}
</main></div>

<style>.tablebox { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }</style>
