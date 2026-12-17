export type Rating = 'need' | 'if_free' | 'pass';
export type Metric = 'dps' | 'tps';
export type Contested = 'yes' | 'no' | 'auto';

export interface Item {
  itemId: number;
  name: string;
  raid: string;
  boss: string;
  slot: string | null;
  armorType: string | null;
  ilvl: number | null;
  quality: string | null;
  tokenFor: number[] | null; // class-piece item ids this token buys
  isManual: boolean;
}

export interface Character {
  name: string;
  class: string; // lower case, e.g. "warrior"
  tmbSpec: string | null;
  simProfile: string | null; // Lyporp slug, e.g. "warrior-fury"
  active: boolean;
}

export interface SimResult { simProfile: string; itemId: number; rating: Rating; gain: number; metric: Metric }
export interface WishlistEntry { character: string; itemId: number; rank: number; isOffspec: boolean }
export interface Received { character: string; itemId: number; receivedAt: string; awardWeight: number }
export interface Decision { itemId: number; contested: Contested; note: string | null; version: number }
export interface OrderEntry { itemId: number; position: number; character: string }
export interface TmbPrio { itemId: number; character: string; rank: number; isReceived: boolean }
export type StepKind = 'add' | 'move' | 'remove';
export interface ChecklistTick { itemId: number; kind: StepKind; character: string; targetPosition: number | null }

export interface Settings {
  raid: string;
  raidGroupName: string;
  simNeed: number; simIfFree: number;
  wlTop: number; wlMid: number; wlLow: number; wlOffspec: number;
  contestedAt: number; uncontestedAt: number;
  weightCap: number; weightFloor: number;
  pos1: number; pos2: number; pos3: number; posRest: number;
  aheadAt: number; behindAt: number;
}

export interface Snapshot {
  items: Item[];
  characters: Character[];
  simResults: SimResult[];
  wishlist: WishlistEntry[];
  received: Received[];
  decisions: Decision[];
  orders: OrderEntry[];
  tmbPrios: TmbPrio[];
  ticks: ChecklistTick[];
  settings: Settings;
  settingsVersion: number;
}

/** A loot order as edited in the UI: groups in rank order; a group of 2+ is a tie. */
export type OrderGroups = string[][];
