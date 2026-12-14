// Funzioni comuni: normalizzazione testi, chiavi, HTTP
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function deaccent(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, ''); }

function norm(s) {
  return deaccent(s).toLowerCase().replace(/&#?\w+;/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

const STOP = new Set(('di del della delle dello degli dei da in a al alla allo ai agli e ed il lo la le i gli un una per con su tra fra ' +
  'edizione ed edition memorial trofeo prova anno the of and city citta asd ssd aps').split(' '));

// Parole significative di un nome evento (senza numeri d'edizione, anni, articoli)
function tokens(name) {
  return norm(name)
    .replace(/\b\d+\s*(a|o|ma|mo|esima|esimo|th|st|nd|rd)\b/g, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\b[ivxlc]+\b/g, w => (w.length <= 5 && /^[ivxlc]+$/.test(w) && !['vi','il','li','ci'].includes(w) ? ' ' : w))
    .replace(/\b\d+\b/g, ' ')
    .split(' ').filter(t => t.length > 1 && !STOP.has(t));
}

function eventKey(name, city) {
  return [...new Set(tokens(name))].sort().join(' ') + '|' + norm(city).split(' ').filter(Boolean).join(' ');
}

function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let i = 0; for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
}
// Quota dei token del nome più corto contenuti nell'altro (utile se un nome è più lungo)
function containment(a, b) {
  const A = new Set(a), B = new Set(b);
  const [s, l] = A.size <= B.size ? [A, B] : [B, A];
  if (!s.size) return 0;
  let i = 0; for (const x of s) if (l.has(x)) i++;
  return i / s.size;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchText(url, { timeout = 15000, retries = 2, headers = {} } = {}) {
  for (let a = 0; a <= retries; a++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'it-IT,it;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' });
      clearTimeout(t);
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (a + 1)); continue; }
      if (!r.ok) return { status: r.status, text: '', url: r.url };
      return { status: r.status, text: await r.text(), url: r.url };
    } catch (e) {
      clearTimeout(t);
      if (a === retries) return { status: 0, text: '', url, error: e.message };
      await sleep(1000 * (a + 1));
    }
  }
  return { status: 0, text: '', url };
}

async function pool(items, n, fn) {
  let i = 0; const out = [];
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

const MESI = { gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12 };
function itDateToIso(s) {
  const m = norm(s).match(/(\d{1,2}) ([a-z]+) (\d{4})/);
  if (!m || !MESI[m[2]]) return null;
  return `${m[3]}-${String(MESI[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function daysBetween(a, b) { return Math.abs((new Date(a) - new Date(b)) / 86400000); }

const REGIONI = { 'emilia r': 'Emilia-Romagna', 'emilia romagna': 'Emilia-Romagna', 'friuli v g': 'Friuli-Venezia Giulia', 'friuli venezia giulia': 'Friuli-Venezia Giulia',
  'bolzano': 'Trentino-Alto Adige', 'trento': 'Trentino-Alto Adige', 'trentino alto adige': 'Trentino-Alto Adige', 'trentino alto adige sudtirol': 'Trentino-Alto Adige',
  'val d aosta': "Valle d'Aosta", 'valle d aosta': "Valle d'Aosta", 'valle d aosta vallee d aoste': "Valle d'Aosta" };
const REGIONI_IT = new Set(['Abruzzo','Basilicata','Calabria','Campania','Emilia-Romagna','Friuli-Venezia Giulia','Lazio','Liguria','Lombardia','Marche','Molise',
  'Piemonte','Puglia','Sardegna','Sicilia','Toscana','Trentino-Alto Adige','Umbria',"Valle d'Aosta",'Veneto']);
function normRegion(r) { const k = norm(r); if (!k) return ''; return REGIONI[k] || String(r).trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); }

function titleCase(s) { return norm(s) ? String(s).toLowerCase().replace(/(^|[\s'(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : ''; }

module.exports = { REGIONI_IT, titleCase, normRegion, UA, norm, deaccent, tokens, eventKey, jaccard, containment, fetchText, pool, sleep, itDateToIso, daysBetween };
