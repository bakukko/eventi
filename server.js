// Dashboard trattative eventi non competitivi
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const express = require('express');
const { db } = require('./lib/db');

const auth = require('./lib/auth');

const app = express();
app.disable('x-powered-by');
// dietro Nginx: fidati solo del primo proxy per ricavare l'IP reale del client
app.set('trust proxy', process.env.TRUST_PROXY ? +process.env.TRUST_PROXY : 'loopback');
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || ''; // es. https://eventi.rossettimauro.work

// Intestazioni di sicurezza
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

// Protezione CSRF: le richieste che modificano dati devono venire dalla dashboard stessa
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (req.headers['x-requested-with'] !== 'eventi') return res.status(403).json({ error: 'richiesta non consentita' });
  if (origin && PUBLIC_ORIGIN && origin !== PUBLIC_ORIGIN) return res.status(403).json({ error: 'origine non consentita' });
  next();
});

// File pubblici: solo pagina di login e stile
app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.post('/api/login', express.json({ limit: '4kb' }), (req, res) => {
  const { username, password, code } = req.body || {};
  const r = auth.login(username, password, code, req.ip, req.headers['user-agent']);
  if (r.error) return setTimeout(() => res.status(401).json({ error: r.error }), 600); // rallenta i tentativi
  auth.setCookie(res, r.sid);
  res.json({ ok: true });
});

// Da qui in poi serve una sessione valida
app.use((req, res, next) => {
  const s = auth.sessionOf(req);
  if (s) { req.user = s.username; req.sessionHash = s.id_hash; return next(); }
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'sessione scaduta' });
  res.redirect('/login');
});
app.post('/api/logout', (req, res) => { auth.logout(req); auth.audit(req.user, req.ip, 'logout'); auth.clearCookie(res); res.json({ ok: true }); });
app.use(express.static(path.join(__dirname, 'private'), { index: 'index.html' }));
app.use('/api/import', express.json({ limit: '25mb' }));
app.use(express.json({ limit: '200kb' }));

// Profilo dell'utente connesso: cambio password con verifica di quella attuale
app.get('/api/me', (req, res) => res.json({ username: req.user }));
app.post('/api/account/password', (req, res) => {
  const { current, next } = req.body || {};
  const r = auth.changePassword(req.user, current, next, req.sessionHash);
  if (r.error) return res.status(400).json({ error: r.error });
  auth.audit(req.user, req.ip, 'password_change');
  res.json({ ok: true });
});

const STATUSES = ['Da contattare', 'Contattato', 'In attesa risposta', 'Da richiamare', 'In trattativa', 'Interessato', 'Acquisito', 'Non interessato', 'Non pertinente'];
const EDITABLE = ['status', 'priority', 'next_action', 'next_action_date', 'notes', 'email', 'phone', 'website', 'facebook', 'organizer', 'excluded', 'excluded_reason', 'endu_status', 'name', 'city', 'province', 'region', 'date', 'type'];

function where(q) {
  const w = [], p = [];
  if (q.excluded !== '1') w.push('excluded = 0');
  if (q.q) { w.push('(name LIKE ? OR city LIKE ? OR organizer LIKE ? OR email LIKE ?)'); p.push(...Array(4).fill(`%${q.q}%`)); }
  if (q.discipline) { w.push('discipline = ?'); p.push(q.discipline); }
  if (q.region) { w.push('region = ?'); p.push(q.region); }
  if (q.status) { w.push('status = ?'); p.push(q.status); }
  if (q.endu) { w.push('endu_status = ?'); p.push(q.endu); }
  if (q.month) { w.push("substr(coalesce(date_2026, date), 6, 2) = ?"); p.push(q.month.padStart(2, '0')); }
  if (q.contacts === 'email') w.push("email <> ''");
  if (q.contacts === 'any') w.push("(email <> '' OR phone <> '')");
  if (q.contacts === 'none') w.push("coalesce(email,'') = '' AND coalesce(phone,'') = ''");
  if (q.due === '1') w.push("next_action_date IS NOT NULL AND next_action_date <> '' AND next_action_date <= date('now')");
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', p };
}
const SORTS = { date: 'coalesce(date_2026, date)', name: 'name', city: 'city', status: 'status', next: "coalesce(nullif(next_action_date,''),'9999')", updated: 'updated_at DESC' };

app.get('/api/events', (req, res) => {
  const { sql, p } = where(req.query);
  const sort = SORTS[req.query.sort] || SORTS.date;
  const rows = db.prepare(`SELECT id, name, discipline, type, date, date_2026, city, province, region, organizer, email, phone, website, facebook,
    endu_status, endu_url, status, priority, next_action, next_action_date, excluded, excluded_reason, source
    FROM events ${sql} ORDER BY ${sort}, name LIMIT 5000`).all(...p);
  const total = db.prepare(`SELECT count(*) n FROM events ${sql}`).get(...p).n;
  res.json({ total, rows });
});

app.get('/api/events/:id', (req, res) => {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'non trovato' });
  ev.activities = db.prepare('SELECT * FROM activities WHERE event_id = ? ORDER BY date DESC, id DESC').all(ev.id);
  res.json(ev);
});

app.patch('/api/events/:id', (req, res) => {
  const set = Object.fromEntries(Object.entries(req.body).filter(([k]) => EDITABLE.includes(k)));
  if (!Object.keys(set).length) return res.status(400).json({ error: 'nessun campo modificabile' });
  db.prepare(`UPDATE events SET ${Object.keys(set).map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...Object.values(set).map(v => (v === undefined ? null : v)), req.params.id);
  res.json(db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id));
});

app.post('/api/events/:id/activities', (req, res) => {
  const { date, channel, outcome, note, status, next_action, next_action_date } = req.body;
  db.prepare('INSERT INTO activities (event_id, date, channel, outcome, note) VALUES (?, ?, ?, ?, ?)')
    .run(req.params.id, date || new Date().toISOString().slice(0, 10), channel || '', outcome || '', note || '');
  const set = {};
  if (status) set.status = status;
  if (next_action !== undefined) set.next_action = next_action;
  if (next_action_date !== undefined) set.next_action_date = next_action_date;
  if (Object.keys(set).length) db.prepare(`UPDATE events SET ${Object.keys(set).map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(set), req.params.id);
  res.json({ ok: true });
});

app.delete('/api/activities/:id', (req, res) => { db.prepare('DELETE FROM activities WHERE id = ?').run(req.params.id); res.json({ ok: true }); });

app.get('/api/meta', (req, res) => {
  const k = db.prepare(`SELECT
    count(*) totale,
    sum(endu_status = 'non su ENDU') non_su_endu,
    sum(endu_status = 'su ENDU') su_endu,
    sum(endu_status = 'forse') forse,
    sum(coalesce(email,'') <> '' OR coalesce(phone,'') <> '') con_contatti,
    sum(status NOT IN ('Da contattare','Non pertinente')) lavorati,
    sum(status IN ('In trattativa','Interessato')) in_trattativa,
    sum(status = 'Acquisito') acquisiti,
    sum(next_action_date <> '' AND next_action_date <= date('now')) scaduti
    FROM events WHERE excluded = 0`).get();
  res.json({
    kpi: k, statuses: STATUSES,
    regions: db.prepare("SELECT region, count(*) n FROM events WHERE excluded = 0 AND region <> '' GROUP BY region ORDER BY region").all(),
    byStatus: db.prepare('SELECT status, count(*) n FROM events WHERE excluded = 0 GROUP BY status').all(),
    excluded: db.prepare('SELECT excluded_reason, count(*) n FROM events WHERE excluded = 1 GROUP BY excluded_reason').all(),
    runs: db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 5').all(),
    running: !!current,
  });
});

app.get('/api/export.csv', (req, res) => {
  auth.audit(req.user, req.ip, 'export_csv', new URLSearchParams(req.query).toString());
  const { sql, p } = where(req.query);
  const rows = db.prepare(`SELECT name, discipline, type, coalesce(date_2026, date) data, city, province, region, organizer, email, phone, website, facebook,
    endu_status, endu_name, endu_url, status, next_action, next_action_date, notes, source_url FROM events ${sql} ORDER BY data`).all(...p);
  const head = Object.keys(rows[0] || { nome: '' });
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="eventi-non-competitivi.csv"');
  res.send('﻿' + [head.join(';'), ...rows.map(r => head.map(h => esc(r[h])).join(';'))].join('\n'));
});

// Avvio scraping in background (uno alla volta)
let current = null;
function runScrape(stepArgs) {
  if (current) return false;
  const logFile = path.join(__dirname, 'data', 'ultimo-scraping.log');
  const out = fs.openSync(logFile, 'w');
  current = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'scrape.js'), ...stepArgs], { stdio: ['ignore', out, out] });
  current.on('exit', () => { current = null; });
  return true;
}
app.post('/api/run', (req, res) => {
  const allowed = ['--fci', '--fiasp', '--endu', '--enrich', '--all'];
  const steps = (req.body.steps || ['--all']).filter(s => allowed.includes(s));
  auth.audit(req.user, req.ip, 'run', steps.join(' '));
  res.json({ started: runScrape(steps) });
});
app.get('/api/run/log', (req, res) => {
  const f = path.join(__dirname, 'data', 'ultimo-scraping.log');
  res.type('text/plain').send(fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').slice(-40).join('\n') : '');
});

// Import della raccolta running.life (file JSON prodotto dallo script del browser)
app.post('/api/import', (req, res) => {
  if (!Array.isArray(req.body) && !Array.isArray(req.body?.out)) return res.status(400).json({ error: 'file non valido' });
  auth.audit(req.user, req.ip, 'import', String((req.body.out || req.body).length));
  const f = path.join(__dirname, 'data', `import-${Date.now()}.json`);
  fs.writeFileSync(f, JSON.stringify(req.body));
  res.json({ started: runScrape(['--import', f, '--fiasp', '--endu', '--enrich']) });
});

// Errori: mai dettagli tecnici verso il browser
app.use((err, req, res, next) => { console.error(err); res.status(err.status || 500).json({ error: err.status === 413 ? 'file troppo grande' : 'errore interno' }); });

const PORT = +(process.env.PORT || 3020);
const HOST = process.env.HOST || '127.0.0.1';
app.listen(PORT, HOST, () => console.log(`Dashboard eventi su http://${HOST}:${PORT}`));

// pulizia periodica sessioni scadute
setInterval(() => db.prepare('DELETE FROM sessions WHERE last_seen < ?').run(Date.now() - 12 * 3600e3), 3600e3).unref();
