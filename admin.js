#!/usr/bin/env node
// Gestione utenti della dashboard (da riga di comando, sul server):
//   node admin.js add <utente>        crea l'utente: chiede la password e mostra la chiave 2FA
//   node admin.js password <utente>   cambia la password
//   node admin.js reset-2fa <utente>  genera una nuova chiave 2FA
//   node admin.js unlock <utente>     sblocca dopo troppi tentativi
//   node admin.js logout-all          chiude tutte le sessioni aperte
//   node admin.js list                elenca utenti e ultimi accessi
//   node admin.js backup              copia del database in data/backup-AAAA-MM-GG.db (tiene 30 giorni)
//   node admin.js postino [lista]     sincronizza su Postino le liste già inviate (o una lista per id/nome)
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const readline = require('node:readline');
const { db } = require('./lib/db');
const auth = require('./lib/auth');

const [cmd, userArg] = process.argv.slice(2);
const user = String(userArg || '').trim().toLowerCase();

function ask(q, hidden = true) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = s => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, a => { rl.close(); if (hidden) process.stdout.write('\n'); res(a); });
  });
}
async function newPassword() {
  const p1 = await ask('Nuova password (min 12 caratteri): ');
  const p2 = await ask('Ripeti la password: ');
  if (p1 !== p2) throw new Error('Le password non coincidono');
  if (p1.length < 12) throw new Error('Password troppo corta (minimo 12 caratteri)');
  return auth.hashPassword(p1);
}
function show2fa(u, secret) {
  console.log('\nAggiungi questa chiave alla tua app Authenticator (Google Authenticator, Authy, 1Password…):');
  console.log(`  Chiave: ${secret.match(/.{1,4}/g).join(' ')}`);
  console.log(`  oppure link: otpauth://totp/Eventi%20ENDU:${encodeURIComponent(u)}?secret=${secret}&issuer=Eventi%20ENDU`);
  console.log('Al login ti verrà chiesto il codice a 6 cifre generato dall\'app.\n');
}

(async () => {
  try {
    if (cmd === 'add') {
      if (!/^[a-z0-9._-]{3,30}$/.test(user)) throw new Error('Nome utente non valido');
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(user)) throw new Error('Utente già esistente');
      const hash = await newPassword();
      const secret = auth.newTotpSecret();
      db.prepare('INSERT INTO users (username, pass_hash, totp_secret) VALUES (?, ?, ?)').run(user, hash, secret);
      console.log(`Utente ${user} creato.`); show2fa(user, secret);
    } else if (cmd === 'password') {
      const hash = await newPassword();
      const r = db.prepare('UPDATE users SET pass_hash = ? WHERE username = ?').run(hash, user);
      db.prepare('DELETE FROM sessions WHERE username = ?').run(user);
      console.log(r.changes ? 'Password aggiornata, sessioni chiuse.' : 'Utente non trovato');
    } else if (cmd === 'reset-2fa') {
      const secret = auth.newTotpSecret();
      const r = db.prepare('UPDATE users SET totp_secret = ? WHERE username = ?').run(secret, user);
      if (!r.changes) throw new Error('Utente non trovato');
      db.prepare('DELETE FROM sessions WHERE username = ?').run(user);
      show2fa(user, secret);
    } else if (cmd === 'unlock') {
      db.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE username = ?').run(user); console.log('Sbloccato.');
    } else if (cmd === 'logout-all') {
      console.log(`Sessioni chiuse: ${db.prepare('DELETE FROM sessions').run().changes}`);
    } else if (cmd === 'backup') {
      const path = require('node:path'), fs = require('node:fs');
      const dir = path.dirname(require('./lib/db').DB_PATH);
      const file = path.join(dir, `backup-${new Date().toISOString().slice(0, 10)}.db`);
      if (fs.existsSync(file)) fs.unlinkSync(file);
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      for (const f of fs.readdirSync(dir)) if (/^backup-\d{4}-\d{2}-\d{2}\.db$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 30 * 864e5) fs.unlinkSync(path.join(dir, f));
      console.log('Backup:', file);
    } else if (cmd === 'postino') {
      const { syncListById } = require('./lib/postino-sync');
      const arg = String(process.argv[3] || '').trim();
      let lists;
      if (arg) {
        lists = db.prepare('SELECT id, name FROM contact_lists WHERE id = ? OR lower(name) = lower(?)').all(/^\d+$/.test(arg) ? +arg : -1, arg);
      } else {
        lists = db.prepare('SELECT id, name FROM contact_lists WHERE postino_list_id IS NOT NULL ORDER BY name').all();
      }
      if (!lists.length) { console.log('Nessuna lista da sincronizzare con Postino.'); return; }
      for (const l of lists) {
        try {
          const r = await syncListById(l.id);
          console.log(`Postino "${l.name}": ${r.createdContacts} nuovi, ${r.updatedExisting} aggiornati, ${r.addedExisting} aggiunti, ${r.alreadyInList} già in lista, ${r.skippedNoEmail} senza email${r.failures.length ? `, ${r.failures.length} errori` : ''}`);
        } catch (e) {
          console.error(`Postino "${l.name}": errore - ${e.message}`);
          process.exitCode = 1;
        }
      }
    } else if (cmd === 'list') {
      for (const u of db.prepare('SELECT username, created_at, locked_until FROM users').all()) {
        const last = db.prepare("SELECT at, ip FROM audit WHERE username = ? AND action = 'login' ORDER BY id DESC LIMIT 1").get(u.username);
        console.log(`${u.username}  creato ${u.created_at}  ultimo accesso ${last ? last.at + ' da ' + last.ip : '—'}${u.locked_until > Date.now() ? '  [BLOCCATO]' : ''}`);
      }
    } else {
      console.log(require('node:fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 10).join('\n'));
    }
  } catch (e) { console.error('Errore:', e.message); process.exitCode = 1; }
})();
