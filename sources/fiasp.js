// Calendario FIASP: serve solo per ESCLUDERE gli eventi FIASP (al momento non gestibili).
const cheerio = require('cheerio');
const { fetchText, norm, tokens, containment, daysBetween } = require('../lib/util');

async function load() {
  const r = await fetchText('https://servizi.fiaspitalia.it/www_eventi.php', { timeout: 30000 });
  const $ = cheerio.load(r.text);
  const rows = [];
  $('tr').each((_, tr) => {
    const c = $(tr).find('td').map((i, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
    const m = (c[0] || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return;
    rows.push({ date: `${m[3]}-${m[2]}-${m[1]}`, name: c[1], place: c[2], placeTokens: norm(c[2]).split(' '), nameTokens: tokens(c[1]) });
  });
  return rows;
}

// Un evento è FIASP se stessa data (±1 giorno) e il comune compare nel luogo FIASP, oppure nome molto simile
function isFiasp(ev, rows) { return !!fiaspMatch(ev, rows); }

function fiaspMatch(ev, rows) {
  const city = norm(ev.city);
  const nt = tokens(ev.name);
  return rows.find(f => {
    const d = daysBetween(f.date, ev.date);
    if (d > 3) return false;
    const cityHit = city && (` ${f.placeTokens.join(' ')} `).includes(` ${city} `);
    const sim = containment(nt, f.nameTokens);
    return (d <= 1 && cityHit) || (d <= 1 && sim >= 0.6) || (cityHit && sim >= 0.5);
  });
}

module.exports = { load, isFiasp, fiaspMatch };
