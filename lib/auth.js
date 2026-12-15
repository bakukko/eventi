// Autenticazione: utenti con password (scrypt) + codice 2FA (TOTP, app Authenticator),
// sessioni con cookie HttpOnly/Secure/SameSite=Strict, blocco dopo tentativi falliti.
const crypto = require('node:crypto');
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  pass_hash TEXT NOT NULL,
  totp_secret TEXT,
  failed INTEGER DEFAULT 0,
  locked_until INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  created INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  ip TEXT, ua TEXT
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT DEFAULT (datetime('now')), username TEXT, ip TEXT, action TEXT, detail TEXT
);
`);

const IDLE_MS = 12 * 3600e3;       // sessione scade dopo 12 ore di inattività
const ABS_MS = 7 * 24 * 3600e3;    // e comunque dopo 7 giorni
const COOKIE = '__Host-eventi_sid';

// ---------- password ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function checkPassword(pw, stored) {
  const [, s, k] = String(stored).split('$');
  if (!s || !k) return false;
  const key = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const ref = Buffer.from(k, 'base64');
  return ref.length === key.length && crypto.timingSafeEqual(ref, key);
}

// ---------- TOTP (RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function base32Decode(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v >= 0) bits += v.toString(2).padStart(5, '0'); }
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function totpAt(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
function checkTotp(secret, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return false;
  const c = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some(d => crypto.timingSafeEqual(Buffer.from(totpAt(secret, c + d)), Buffer.from(String(code))));
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

// ---------- limiti tentativi per IP (in memoria) ----------
const ipFails = new Map(); // ip -> { n, until }
function ipBlocked(ip) { const r = ipFails.get(ip); return r && r.until > Date.now(); }
function ipFail(ip) {
  const r = ipFails.get(ip) || { n: 0, until: 0 }; r.n++;
  if (r.n >= 10) { r.until = Date.now() + 30 * 60e3; r.n = 0; }
  ipFails.set(ip, r);
}

function audit(username, ip, action, detail = '') {
  db.prepare('INSERT INTO audit (username, ip, action, detail) VALUES (?, ?, ?, ?)').run(username || null, ip || null, action, detail);
  // riga leggibile da fail2ban
  if (action === 'login_failed') console.warn(`[auth] login fallito user=${username || '-'} ip=${ip}`);
}

const sha = s => crypto.createHash('sha256').update(s).digest('hex');

function login(username, password, code, ip, ua) {
  if (ipBlocked(ip)) return { error: 'Troppi tentativi da questo indirizzo. Riprova più tardi.' };
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim().toLowerCase());
  const now = Date.now();
  if (u && u.locked_until > now) { audit(u.username, ip, 'login_failed', 'account bloccato'); return { error: 'Account temporaneamente bloccato. Riprova più tardi.' }; }
  // verifica sempre una password (anche se l'utente non esiste) per non rivelare quali utenti esistono
  const okPw = checkPassword(String(password || ''), u ? u.pass_hash : hashDummy);
  const okCode = u && (!u.totp_secret || checkTotp(u.totp_secret, code));
  if (!u || !okPw || !okCode) {
    ipFail(ip);
    if (u) {
      const failed = u.failed + 1;
      db.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE username = ?')
        .run(failed >= 5 ? 0 : failed, failed >= 5 ? now + 15 * 60e3 : 0, u.username);
    }
    audit(u?.username || String(username || '').slice(0, 40), ip, 'login_failed');
    return { error: 'Credenziali o codice non validi.' };
  }
  db.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE username = ?').run(u.username);
  const sid = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (id_hash, username, created, last_seen, ip, ua) VALUES (?, ?, ?, ?, ?, ?)').run(sha(sid), u.username, now, now, ip, String(ua || '').slice(0, 200));
  audit(u.username, ip, 'login');
  return { sid, username: u.username };
}
const hashDummy = hashPassword(crypto.randomBytes(12).toString('hex'));

function cookieOf(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  return m ? m[1] : null;
}
function sessionOf(req) {
  const sid = cookieOf(req); if (!sid) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE id_hash = ?').get(sha(sid));
  const now = Date.now();
  if (!s) return null;
  if (now - s.last_seen > IDLE_MS || now - s.created > ABS_MS) { db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(s.id_hash); return null; }
  if (now - s.last_seen > 60e3) db.prepare('UPDATE sessions SET last_seen = ? WHERE id_hash = ?').run(now, s.id_hash);
  return s;
}
function setCookie(res, sid) {
  res.setHeader('Set-Cookie', `${COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ABS_MS / 1000}`);
}
function clearCookie(res) { res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`); }
function logout(req) { const sid = cookieOf(req); if (sid) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha(sid)); }

// Cambio password dall'account autenticato: richiede la password attuale e
// chiude tutte le altre sessioni dello stesso utente.
function changePassword(username, currentPw, newPw, keepIdHash) {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u) return { error: 'Utente non trovato.' };
  if (!checkPassword(String(currentPw || ''), u.pass_hash)) return { error: 'Password attuale non corretta.' };
  const pw = String(newPw || '');
  if (pw.length < 12) return { error: 'La nuova password deve avere almeno 12 caratteri.' };
  if (pw.length > 200) return { error: 'La nuova password è troppo lunga.' };
  if (pw === String(currentPw || '')) return { error: 'La nuova password deve essere diversa da quella attuale.' };
  db.prepare('UPDATE users SET pass_hash = ? WHERE username = ?').run(hashPassword(pw), u.username);
  if (keepIdHash) db.prepare('DELETE FROM sessions WHERE username = ? AND id_hash <> ?').run(u.username, keepIdHash);
  else db.prepare('DELETE FROM sessions WHERE username = ?').run(u.username);
  return { ok: true };
}

module.exports = { hashPassword, checkPassword, newTotpSecret, totpAt, checkTotp, login, logout, sessionOf, setCookie, clearCookie, audit, changePassword };
