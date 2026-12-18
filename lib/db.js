// Database SQLite (modulo nativo di Node 22, nessuna dipendenza)
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'eventi.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT UNIQUE NOT NULL,            -- nome normalizzato + comune (indipendente dall'anno)
  name TEXT NOT NULL,
  discipline TEXT,                     -- podismo | ciclismo
  type TEXT,                           -- camminata, cicloturistica, randonnée, gravel, ...
  date TEXT,                           -- data edizione più recente trovata (YYYY-MM-DD)
  date_end TEXT,
  year INTEGER,
  date_2026 TEXT,                      -- data dell'edizione 2026, se nota
  city TEXT, province TEXT, region TEXT, lat REAL, lng REAL,
  organizer TEXT,
  website TEXT, email TEXT, phone TEXT, facebook TEXT,
  contacts_source TEXT,                -- da dove arrivano email/telefono
  distances TEXT, description TEXT,
  source TEXT, source_url TEXT, source_id TEXT,
  is_fiasp INTEGER DEFAULT 0,
  excluded INTEGER DEFAULT 0, excluded_reason TEXT,
  endu_status TEXT DEFAULT 'da verificare',  -- su ENDU | forse | non su ENDU | da verificare
  endu_event_id INTEGER, endu_name TEXT, endu_url TEXT, endu_score REAL, endu_checked_at TEXT,
  enriched_at TEXT,
  -- trattativa
  status TEXT DEFAULT 'Da contattare',
  priority TEXT,
  next_action TEXT, next_action_date TEXT,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_events_date ON events(date);
CREATE INDEX IF NOT EXISTS ix_events_status ON events(status);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date TEXT DEFAULT (date('now')),
  channel TEXT, outcome TEXT, note TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT DEFAULT (datetime('now')), finished_at TEXT,
  steps TEXT, summary TEXT
);
CREATE TABLE IF NOT EXISTS contact_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  postino_list_id TEXT,
  postino_synced_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS list_events (
  list_id INTEGER NOT NULL REFERENCES contact_lists(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  added_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (list_id, event_id)
);
CREATE INDEX IF NOT EXISTS ix_list_events_event ON list_events(event_id);
`);

// Migrazioni leggere per database già esistenti
{
  const cols = db.prepare('PRAGMA table_info(contact_lists)').all().map(c => c.name);
  if (!cols.includes('postino_list_id')) db.exec('ALTER TABLE contact_lists ADD COLUMN postino_list_id TEXT');
  if (!cols.includes('postino_synced_at')) db.exec('ALTER TABLE contact_lists ADD COLUMN postino_synced_at TEXT');
}

// Campi che lo scraper può aggiornare; quelli della trattativa non vengono mai toccati.
const SCRAPED = ['name','discipline','type','date','date_end','year','date_2026','city','province','region','lat','lng',
  'organizer','website','email','phone','facebook','contacts_source','distances','description',
  'source','source_url','source_id','is_fiasp','excluded','excluded_reason'];

function upsertEvent(ev) {
  const cur = db.prepare('SELECT * FROM events WHERE key = ?').get(ev.key);
  if (!cur) {
    const cols = ['key', ...SCRAPED.filter(c => ev[c] !== undefined)];
    const sql = `INSERT INTO events (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
    db.prepare(sql).run(...cols.map(c => ev[c] ?? null));
    return 'inserted';
  }
  const upd = {};
  for (const c of SCRAPED) {
    if (ev[c] === undefined || ev[c] === null || ev[c] === '') continue;
    // contatti: non sovrascrivere quelli già presenti (potresti averli corretti a mano)
    if (['email','phone','website','facebook','organizer'].includes(c) && cur[c]) continue;
    // date: tieni l'edizione più recente
    if (c === 'date' && cur.date && ev.date < cur.date) continue;
    if (['date_end','year'].includes(c) && cur.date && ev.date && ev.date < cur.date) continue;
    if (c === 'date_2026' && cur.date_2026) continue;
    // esclusioni decise a mano dalla dashboard: lo scraper non le tocca
    if (['excluded', 'excluded_reason', 'is_fiasp'].includes(c) && cur.excluded_reason === 'Escluso a mano') continue;
    if (cur[c] !== ev[c]) upd[c] = ev[c];
  }
  if (Object.keys(upd).length) {
    const sets = Object.keys(upd).map(c => `${c} = ?`).join(', ');
    db.prepare(`UPDATE events SET ${sets}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(upd), cur.id);
    return 'updated';
  }
  return 'unchanged';
}

module.exports = { db, upsertEvent, DB_PATH };
