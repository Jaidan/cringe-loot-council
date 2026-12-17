CREATE TABLE items (
  item_id INTEGER PRIMARY KEY, name TEXT NOT NULL, raid TEXT NOT NULL, boss TEXT NOT NULL,
  slot TEXT, armor_type TEXT, ilvl INTEGER, quality TEXT, token_for TEXT,
  is_manual INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE TABLE characters (
  name TEXT PRIMARY KEY COLLATE NOCASE, class TEXT NOT NULL, tmb_spec TEXT, sim_profile TEXT,
  active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
);
CREATE TABLE sim_results (
  sim_profile TEXT NOT NULL, item_id INTEGER NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('need','if_free','pass')), gain REAL NOT NULL,
  metric TEXT NOT NULL CHECK (metric IN ('dps','tps')),
  PRIMARY KEY (sim_profile, item_id)
);
CREATE TABLE wishlist_entries (character TEXT NOT NULL COLLATE NOCASE, item_id INTEGER NOT NULL, rank INTEGER NOT NULL, is_offspec INTEGER NOT NULL);
CREATE TABLE received (
  character TEXT NOT NULL COLLATE NOCASE, item_id INTEGER NOT NULL, received_at TEXT NOT NULL, award_weight REAL NOT NULL,
  PRIMARY KEY (character, item_id, received_at)
);
CREATE TABLE tmb_prios_snapshot (item_id INTEGER NOT NULL, character TEXT NOT NULL COLLATE NOCASE, rank INTEGER NOT NULL, is_received INTEGER NOT NULL);
CREATE TABLE decisions (
  item_id INTEGER PRIMARY KEY, contested TEXT NOT NULL DEFAULT 'auto' CHECK (contested IN ('yes','no','auto')),
  note TEXT, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE loot_order (item_id INTEGER NOT NULL, position INTEGER NOT NULL, character TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (item_id, character));
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
INSERT INTO settings (id, json, version) VALUES (1, '{}', 0);
CREATE TABLE checklist_ticks (
  item_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('add','move','remove')), character TEXT NOT NULL COLLATE NOCASE,
  target_position INTEGER NOT NULL DEFAULT 0, ticked_by TEXT NOT NULL, ticked_at TEXT NOT NULL,
  PRIMARY KEY (item_id, kind, character, target_position)
);
CREATE TABLE imports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, filename TEXT, uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL, summary TEXT NOT NULL);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, before TEXT, after TEXT);
