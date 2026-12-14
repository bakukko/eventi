#!/usr/bin/env node
// Uso:
//   node scrape.js --all                       FCI + FIASP + confronto ENDU + arricchimento contatti
//   node scrape.js --import file.json          importa la raccolta running.life fatta dal browser
//   node scrape.js --fci | --fiasp | --endu | --enrich [--limit 200] [--force]
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const { db, upsertEvent } = require('./lib/db');
const { pool, norm } = require('./lib/util');

const args = process.argv.slice(2);
const has = f => args.includes(f) || args.includes('--all');
const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const ANNI = (process.env.ANNI || '2026,2027').split(',').map(Number);
const CONC = +(process.env.CONCURRENCY || 5);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function stepFci() {
  const fci = require('./sources/fci');
  const evs = await fci.run({ from: `${Math.min(...ANNI)}-01-01`, to: `${Math.max(...ANNI)}-12-31`, log, concurrency: 4 });
  const c = count(evs.map(upsertEvent));
  log(`FCI salvati: ${JSON.stringify(c)}`);
  return { fci: evs.length, ...prefix('fci_', c) };
}

function stepImport(file) {
  const rl = require('./sources/runninglife');
  const evs = rl.fromFile(file);
  const c = count(evs.map(upsertEvent));
  log(`running.life importati da ${file}: ${evs.length} (${evs.filter(e => !e.excluded).length} interamente non competitivi) ${JSON.stringify(c)}`);
  return { import: evs.length, ...prefix('rl_', c) };
}

async function stepFiasp() {
  const fiasp = require('./sources/fiasp');
  const rows = await fiasp.load();
  log(`FIASP: ${rows.length} manifestazioni in calendario`);
  if (rows.length < 50) { log('FIASP: calendario non letto correttamente, salto il passo'); return { fiasp: 'saltato' }; }
  // Rivaluta tutti gli eventi podistici non esclusi a mano (così una correzione delle regole si applica anche ai vecchi)
  const evs = db.prepare(`SELECT id, name, city, date, is_fiasp, excluded, excluded_reason FROM events
    WHERE discipline = 'podismo' AND (excluded = 0 OR excluded_reason = 'FIASP')`).all();
  const setF = db.prepare("UPDATE events SET is_fiasp = 1, excluded = 1, excluded_reason = 'FIASP', updated_at = datetime('now') WHERE id = ?");
  const unsetF = db.prepare("UPDATE events SET is_fiasp = 0, excluded = 0, excluded_reason = '', updated_at = datetime('now') WHERE id = ?");
  let n = 0, un = 0;
  for (const e of evs) {
    const hit = e.date && fiasp.isFiasp(e, rows);
    if (hit) { if (e.excluded_reason !== 'FIASP') setF.run(e.id); n++; }
    else if (e.excluded_reason === 'FIASP') { unsetF.run(e.id); un++; }
  }
  log(`FIASP: ${n} eventi esclusi come FIASP${un ? `, ${un} riammessi` : ''}`);
  return { fiasp_esclusi: n };
}

async function stepEndu() {
  const endu = require('./sources/endu');
  const list = await endu.loadEndu({ from: `${Math.min(...ANNI) - 1}-01-01`, to: `${Math.max(...ANNI)}-12-31`, log });
  const byCity = endu.indexByCity(list);
  const evs = db.prepare('SELECT id, name, city, date, date_2026, discipline FROM events').all();
  const upd = db.prepare(`UPDATE events SET endu_status = ?, endu_event_id = ?, endu_name = ?, endu_url = ?, endu_score = ?, endu_checked_at = datetime('now') WHERE id = ?`);
  const c = {};
  for (const e of evs) {
    const m = endu.bestMatch(e, list, byCity);
    const st = m ? m.status : 'non su ENDU';
    c[st] = (c[st] || 0) + 1;
    upd.run(st, m?.e.id ?? null, m ? `${m.e.name} (${m.e.city}, ${m.e.date})` : null, m ? `https://www.endu.net/it/events/${m.e.slug}` : null, m ? +m.score.toFixed(2) : null, e.id);
  }
  log(`ENDU: ${JSON.stringify(c)}`);
  return prefix('endu_', c);
}

async function stepEnrich() {
  const { enrichOne, cleanEmails } = require('./sources/enrich');
  // pulizia delle email già salvate (entità HTML, refusi tipo "info@sito,it")
  for (const r of db.prepare("SELECT id, email FROM events WHERE email <> ''").all()) {
    const c = cleanEmails(r.email.split(/[,;\s]+/)).slice(0, 2).join(', ');
    if (c !== r.email) db.prepare('UPDATE events SET email = ? WHERE id = ?').run(c, r.id);
  }
  const limit = +(val('--limit') || 100000);
  const force = args.includes('--force');
  const evs = db.prepare(`SELECT * FROM events WHERE excluded = 0 AND (website <> '' OR facebook <> '')
     AND (email IS NULL OR email = '' OR phone IS NULL OR phone = '') ${force ? '' : 'AND enriched_at IS NULL'} ORDER BY date LIMIT ?`).all(limit);
  log(`Arricchimento contatti: ${evs.length} eventi da visitare`);
  let done = 0, found = 0;
  await pool(evs, CONC, async (e) => {
    try {
      const r = await enrichOne(e);
      const set = { enriched_at: new Date().toISOString() };
      if (!e.email && r.email) set.email = r.email;
      if (!e.phone && r.phone) set.phone = r.phone;
      if (!e.facebook && r.facebook) set.facebook = r.facebook;
      if ((set.email || set.phone) && r.contacts_source) set.contacts_source = [e.contacts_source, r.contacts_source].filter(Boolean).join(' ');
      if (set.email || set.phone) found++;
      const cols = Object.keys(set);
      db.prepare(`UPDATE events SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(set), e.id);
    } catch (err) { /* sito irraggiungibile: si riprova al prossimo --force */ }
    if (++done % 25 === 0) log(`  ${done}/${evs.length} visitati, contatti trovati per ${found}`);
  });
  log(`Arricchimento: contatti trovati per ${found} eventi su ${evs.length}`);
  return { arricchiti: found, visitati: evs.length };
}

const count = arr => arr.reduce((a, x) => (a[x] = (a[x] || 0) + 1, a), {});
const prefix = (p, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [p + k, v]));

(async () => {
  const run = db.prepare('INSERT INTO runs (steps) VALUES (?)').run(args.join(' '));
  const summary = {};
  try {
    if (val('--import')) Object.assign(summary, stepImport(val('--import')));
    if (has('--fci')) Object.assign(summary, await stepFci());
    if (has('--fiasp')) Object.assign(summary, await stepFiasp());
    if (has('--endu')) Object.assign(summary, await stepEndu());
    if (has('--enrich')) Object.assign(summary, await stepEnrich());
    if (!Object.keys(summary).length) console.log('Nessun passo richiesto. Vedi le istruzioni in testa al file.');
  } catch (e) {
    summary.errore = e.message; console.error(e);
    process.exitCode = 1;
  } finally {
    db.prepare("UPDATE runs SET finished_at = datetime('now'), summary = ? WHERE id = ?").run(JSON.stringify(summary), run.lastInsertRowid);
    log('Fine:', JSON.stringify(summary));
  }
})();
