import { fairness } from '../../core/fairness';
import { buildIndex } from '../../core/index';
import type { Contested, OrderGroups, Settings, Snapshot } from '../../core/types';
import { api, ApiError, type Me } from './api';

class Store {
  snapshot = $state<Snapshot | null>(null);
  me = $state<Me>({ officer: false, who: null, authMode: 'passphrase', loginUrl: null });
  toast = $state<string | null>(null);
  selectedItem = $state<number | null>(null);
  ix = $derived(this.snapshot ? buildIndex(this.snapshot) : null);
  report = $derived(this.ix ? fairness(this.ix) : null);

  async load() {
    const [me, snapshot] = await Promise.all([api.me(), api.state()]);
    this.me = me;
    this.snapshot = snapshot;
  }

  say(msg: string) {
    this.toast = msg;
    setTimeout(() => { if (this.toast === msg) this.toast = null; }, 4000);
  }

  private version(itemId: number) {
    return this.snapshot?.decisions.find((d) => d.itemId === itemId)?.version ?? 0;
  }

  /** Runs a write, reloads, and turns a version conflict into a message. Returns true if saved. */
  private async write(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
    try {
      await fn();
      if (ok) this.say(ok);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) this.say('Another officer saved this first. Showing their version; redo your change on it.');
      else this.say(e instanceof Error ? e.message : 'Save failed');
      return false;
    } finally {
      await this.load();
    }
  }

  saveOrder(itemId: number, groups: OrderGroups) { return this.write(() => api.saveOrder(itemId, groups, this.version(itemId)), 'Loot order saved'); }
  saveDecision(itemId: number, contested: Contested, note: string | null) { return this.write(() => api.saveDecision(itemId, contested, note, this.version(itemId))); }
  saveCharacter(name: string, patch: { simProfile?: string | null; active?: boolean }) { return this.write(() => api.saveCharacter(name, patch)); }
  saveSettings(patch: Partial<Settings>) { return this.write(() => api.saveSettings(patch, this.snapshot?.settingsVersion ?? 0), 'Settings saved'); }
}

export const store = new Store();
