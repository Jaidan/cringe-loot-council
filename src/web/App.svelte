<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from './lib/api';
  import { store } from './lib/store.svelte';
  import Fairness from './screens/Fairness.svelte';
  import Exports from './screens/Exports.svelte';
  import Imports from './screens/Imports.svelte';
  import Items from './screens/Items.svelte';
  import Roster from './screens/Roster.svelte';
  import Settings from './screens/Settings.svelte';

  const TABS = [['items', 'Items'], ['fairness', 'Fairness'], ['roster', 'Roster'], ['imports', 'Imports'], ['exports', 'Exports'], ['settings', 'Settings']] as const;
  type Tab = (typeof TABS)[number][0];
  const fromHash = (): Tab => (TABS.find(([k]) => location.hash === `#/${k}`)?.[0] ?? 'items');
  let tab = $state<Tab>(fromHash());
  let loginName = $state(''), loginPass = $state(''), showLogin = $state(false), loadError = $state<string | null>(null);

  onMount(() => {
    const onHash = () => (tab = fromHash());
    window.addEventListener('hashchange', onHash);
    store.load().catch((e) => (loadError = e.message));
    return () => window.removeEventListener('hashchange', onHash);
  });

  async function login(e: SubmitEvent) {
    e.preventDefault();
    try { await api.login(loginName, loginPass); showLogin = false; await store.load(); } catch (err) { store.say((err as Error).message); }
  }
  async function logout() {
    try { await api.logout(); await store.load(); } catch (err) { store.say((err as Error).message); }
  }
  const lyporpLogin = () => `${store.me.loginUrl}?next=${encodeURIComponent(location.pathname + location.hash)}`;
</script>

<header class="top">
  <a class="brand" href="#/items">&lt;Cringe&gt; <span>· Loot council</span></a>
  <nav aria-label="Loot council">
    {#each TABS as [key, label] (key)}
      <a href={`#/${key}`} aria-current={tab === key ? 'page' : undefined}>{label}</a>
    {/each}
  </nav>
  <div class="who">
    {#if store.me.officer}
      Signed in as {store.me.who} <span class="tag gold">Officer</span>
      {#if store.me.authMode === 'passphrase'}<button class="btn ghost" onclick={logout}>Sign out</button>{/if}
    {:else if store.me.authError}
      <span class="tag warn">{store.me.authError}</span>
    {:else if store.me.authMode === 'lyporp' && store.me.loginUrl}
      <a class="btn" href={lyporpLogin()}>Sign in with Discord</a>
    {:else if store.me.authMode === 'passphrase'}
      <button class="btn ghost" onclick={() => (showLogin = !showLogin)}>Officer sign in</button>
    {/if}
  </div>
</header>

{#if showLogin}
  <form class="login panel" onsubmit={login}>
    <label>Your name <input bind:value={loginName} required maxlength="40" autocomplete="username"></label>
    <label>Officer passphrase <input bind:value={loginPass} type="password" required autocomplete="current-password"></label>
    <button class="btn">Sign in</button>
  </form>
{/if}

{#if loadError}
  <div class="layout"><main><p class="tag warn">Could not load: {loadError}</p></main></div>
{:else if !store.snapshot}
  <div class="layout"><main><p class="muted">Loading…</p></main></div>
{:else}
  {#if tab === 'items'}<Items />
  {:else if tab === 'fairness'}<Fairness />
  {:else if tab === 'roster'}<Roster />
  {:else if tab === 'settings'}<Settings />
  {:else if tab === 'imports'}<Imports />
  {:else if tab === 'exports'}<Exports />
  {/if}
{/if}

{#if store.toast}<div class="toast" role="status">{store.toast}</div>{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 24px; padding: 14px 28px; border-bottom: 1px solid var(--line); background: rgba(17,13,10,.95); }
  .brand { font: 700 18px var(--font-display); text-decoration: none; }
  .brand span { color: var(--ink-3); font-weight: 500; }
  nav { display: flex; flex-wrap: wrap; gap: 4px; font: 600 14px var(--font-display); }
  nav a { padding: 8px 14px; border-radius: var(--radius); color: var(--ink-2); text-decoration: none; }
  nav a[aria-current="page"] { background: #2A2118; color: var(--gold); }
  .who { margin-left: auto; display: flex; align-items: center; gap: 10px; color: var(--ink-2); font-size: 13px; }
  .login { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 16px 28px; }
  .login label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); }
</style>
