// Confronto con ENDU tramite l'API pubblica del calendario (www.endu.net/api/events)
const { fetchText, norm, tokens, jaccard, containment, sleep } = require('../lib/util');

async function loadEndu({ from = '2025-01-01', to = '2027-12-31', log = console.log } = {}) {
  const base = `https://www.endu.net/api/events?dateFrom=${from}&dateTo=${to}&pageSize=500&sort=date.from`;
  const all = []; let tok = null;
  for (let i = 0; i < 60; i++) {
    const r = await fetchText(base + (tok ? '&sequenceToken=' + encodeURIComponent(tok) : ''), { headers: { Accept: 'application/json' } });
    let j; try { j = JSON.parse(r.text); } catch { throw new Error('Risposta ENDU non valida: ' + r.status); }
    if (!j.items || !j.items.length) break;
    all.push(...j.items);
    tok = j.items[j.items.length - 1].sequenceToken;
    if (j.items.length < 500) break;
    await sleep(200);
  }
  log(`ENDU: ${all.length} edizioni caricate (${from} → ${to})`);
  return all.filter(e => !e.location?.country || e.location.country === 'ITA').map(e => ({
    id: e.id, name: e.name, slug: e.slug, date: (e.date?.from || '').slice(0, 10),
    city: e.location?.city || '', cityN: norm(e.location?.city || ''), prov: e.location?.district || '',
    sport: e.sport?.id, tokens: tokens(e.name), published: e.published,
  }));
}

function doyDiff(a, b) { // distanza tra date "anniversarie" (ignora l'anno)
  const da = new Date(a), db = new Date(b);
  const x = Math.abs((Date.UTC(2000, da.getUTCMonth(), da.getUTCDate()) - Date.UTC(2000, db.getUTCMonth(), db.getUTCDate())) / 86400000);
  return Math.min(x, 366 - x);
}

function cityEq(a, b) { return a && b && (a === b || (a.length > 4 && b.length > 4 && (a.includes(b) || b.includes(a)))); }

// Parole troppo generiche per dire che due eventi sono lo stesso
const GENERIC = new Set(('pedalata pedalate ecologica ecologico cicloturistica cicloturistico raduno gravel granfondo gran fondo mediofondo ' +
  'randonnee rando giro bike bici mtb marathon maratona mezza run running corsa corri camminata camminate marcia passeggiata trail ' +
  'race cup day tour festa memorial trofeo coppa notturna non competitiva competitiva edizione experience classic classica family kids ' +
  'walk walking nordic cicloturismo ciclostorica legend eroica km strada campionato regionale provinciale nazionale italiano prova societa aspettando powered by').split(' '));
const matchTokens = (name, city) => { const c = new Set(norm(city).split(' ')); return tokens(name).filter(t => !GENERIC.has(t) && !c.has(t)); };

function bestMatch(ev, endu, byCity) {
  const nt = matchTokens(ev.name, ev.city);
  const cn = norm(ev.city);
  const dates = [ev.date, ev.date_2026].filter(Boolean);
  let best = null;
  const consider = (e) => {
    const et = e.mtokens || (e.mtokens = matchTokens(e.name, e.city));
    const both2 = Math.min(nt.length, et.length) >= 2;
    const jac = nt.length && et.length ? jaccard(nt, et) : 0;
    const con = both2 ? containment(nt, et) * 0.9 : 0;
    const sim = Math.max(jac, con);
    const city = cityEq(cn, e.cityN);
    const sameSport = sportOf(e) === ev.discipline;
    const sameDay = dates.some(d => e.date && Math.abs((new Date(d) - new Date(e.date)) / 86400000) <= 2);
    const near = dates.some(d => e.date && doyDiff(d, e.date) <= 7);
    let status = null;
    if ((city && sim >= 0.5 && sameSport) || (jac >= 0.85 && both2) || (city && sameDay && sim >= 0.3 && sameSport)) status = 'su ENDU';
    else if ((city && sim >= 0.3) || (sim >= 0.6 && both2) || (city && sameDay && sameSport)) status = 'forse';
    const score = sim + (city ? 0.3 : 0) + (near ? 0.15 : 0);
    if (status && (!best || rank(status) > rank(best.status) || (rank(status) === rank(best.status) && score > best.score))) best = { e, status, score };
  };
  for (const e of byCity.get(cn) || []) consider(e);
  if (nt.length >= 2) for (const e of endu) if (e.cityN !== cn && jaccard(nt, e.mtokens || (e.mtokens = matchTokens(e.name, e.city))) >= 0.4) consider(e);
  return best;
}
const rank = s => ({ 'su ENDU': 2, forse: 1 }[s] || 0);
const sportOf = e => (/cycl|bike|mtb/.test(e.sport || '') ? 'ciclismo' : /run|walk|trail/.test(e.sport || '') ? 'podismo' : e.sport);

function indexByCity(endu) {
  const m = new Map();
  for (const e of endu) { if (!m.has(e.cityN)) m.set(e.cityN, []); m.get(e.cityN).push(e); }
  return m;
}

module.exports = { loadEndu, bestMatch, indexByCity };
