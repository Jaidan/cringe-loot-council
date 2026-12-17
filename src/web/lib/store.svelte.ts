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

  /** Bumped on every 409 so editors drop local edits and show the other officer's version. */
  conflicts = $state(0);
  private queue: Promise<unknown> = Promise.resolve();

  private version(itemId: number) {
    return this.snapshot?.decisions.find((d) => d.itemId === itemId)?.version ?? 0;
  }

  /**
   * Runs a write, reloads, and turns a version conflict into a message. Returns true if saved.
   * Writes run one at a time; `fn` reads versions when its turn comes, after the previous reload.
   */
  private write(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      let saved = false;
      try {
        await fn();
        if (ok) this.say(ok);
        saved = true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          this.conflicts++;
          this.say('Another officer saved this first. Showing their version; redo your change on it.');
        } else this.say(e instanceof Error ? e.message : 'Save failed');
      }
      try { await this.load(); } catch (e) { this.say(`${saved ? 'Saved, but reloading failed' : 'Reloading failed'}: ${e instanceof Error ? e.message : 'unknown error'}`); }
      return saved;
    };
    const result = this.queue.then(run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  saveOrder(itemId: number, groups: OrderGroups) { return this.write(() => api.saveOrder(itemId, groups, this.version(itemId)), 'Loot order saved'); }
  /** Fields left out of the patch are read from the snapshot when the write's turn comes, so queued writes never revert each other. */
  saveDecision(itemId: number, patch: { contested?: Contested; note?: string | null }) {
    return this.write(() => {
      const d = this.snapshot?.decisions.find((x) => x.itemId === itemId);
      return api.saveDecision(itemId, patch.contested ?? d?.contested ?? 'auto', patch.note !== undefined ? patch.note : d?.note ?? null, this.version(itemId));
    });
  }
  saveCharacter(name: string, patch: { simProfile?: string | null; active?: boolean }) { return this.write(() => api.saveCharacter(name, patch)); }
  saveSettings(patch: Partial<Settings>) { return this.write(() => api.saveSettings(patch, this.snapshot?.settingsVersion ?? 0), 'Settings saved'); }
}

export const store = new Store();
