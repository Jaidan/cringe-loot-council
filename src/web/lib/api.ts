import type { ChecklistItem } from '../../core/export/tmbChecklist';
import type { Contested, Item, OrderGroups, Settings, Snapshot, StepKind } from '../../core/types';

export interface Me { officer: boolean; who: string | null; authError?: string; authMode: 'lyporp' | 'access' | 'passphrase'; loginUrl: string | null }
export interface ImportResult { summary: string[]; errors: string[] }
export type ImportKind = 'loot-csv' | 'tmb-characters' | 'lyporp-json' | 'lyporp-fetch';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) { super(message); }
}

// Relative to the page, so it works under any base path.
const apiBase = () => new URL('api/', location.href.split('#')[0]).toString();

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(apiBase() + path, {
    method, credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error ?? `Request failed (${r.status})`, data);
  return data as T;
}

export const api = {
  me: () => call<Me>('GET', 'me'),
  state: () => call<Snapshot>('GET', 'state'),
  // The Worker answers { officer, who }; callers reload /me afterwards.
  login: (name: string, passphrase: string) => call<{ officer: boolean; who: string }>('POST', 'login', { name, passphrase }),
  logout: () => call('POST', 'logout', {}),
  saveOrder: (itemId: number, groups: OrderGroups, version: number) => call<{ version: number }>('PUT', `orders/${itemId}`, { groups, version }),
  saveDecision: (itemId: number, contested: Contested, note: string | null, version: number) => call<{ version: number }>('PUT', `decisions/${itemId}`, { contested, note, version }),
  saveCharacter: (name: string, patch: { simProfile?: string | null; active?: boolean }) => call('PUT', `characters/${encodeURIComponent(name)}`, patch),
  saveSettings: (settings: Partial<Settings>, version: number) => call<{ settings: Settings; version: number }>('PUT', 'settings', { settings, version }),
  saveItem: (item: Partial<Item> & { itemId: number }) => call<Item>('PUT', `items/${item.itemId}`, item),
  tick: (t: { itemId: number; kind: StepKind; character: string; targetPosition: number | null; ticked: boolean }) => call('PUT', 'ticks', t),
  importPreview: (kind: ImportKind, text: string, filename?: string) => call<ImportResult>('POST', `imports/${kind}/preview`, { text, filename }),
  importApply: (kind: ImportKind, text: string, filename?: string) => call<ImportResult>('POST', `imports/${kind}/apply`, { text, filename }),
  checklist: () => call<ChecklistItem[]>('GET', 'exports/tmb-checklist'),
  gargul: async () => {
    const r = await fetch(apiBase() + 'exports/gargul.txt', { credentials: 'same-origin' });
    if (!r.ok) throw new ApiError(r.status, `Request failed (${r.status})`, null);
    return r.text();
  },
  exportUrl: (name: 'items.csv' | 'priority.csv') => apiBase() + `exports/${name}`,
};
