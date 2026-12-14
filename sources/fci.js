// Fonte ciclismo: calendario pubblico Federciclismo (members.federciclismo.it)
// Prende i settori Amatoriale (4) e Fuoristrada (3) e tiene solo la classe NON COMPETITIVA.
// Il dettaglio di ogni gara riporta organizzatore, telefono ed email.
const cheerio = require('cheerio');
const { fetchText, pool, sleep, itDateToIso, eventKey, norm, normRegion, titleCase } = require('../lib/util');

const BASE = 'https://members.federciclismo.it';
const SECTORS = [4, 3];

function fmt(d) { const [y, m, g] = d.split('-'); return `${g}%2F${m}%2F${y}`; }

async function listPage(sector, from, to, page) {
  const url = `${BASE}/race?sectorId=${sector}&StartDt=${fmt(from)}&EndDt=${fmt(to)}&page=${page}`;
  const r = await fetchText(url);
  const $ = cheerio.load(r.text);
  const items = [];
  $('ul.GareList > li').each((_, li) => {
    const a = $(li).find('a[href^="/race/detail/"]').first();
    if (!a.length) return;
    const spans = a.find('span').map((i, s) => $(s).text().trim()).get();
    const h3 = a.find('h3').text().trim();
    const h4 = a.find('h4').text().trim();
    items.push({
      id: (a.attr('href').match(/detail\/(\d+)/) || [])[1],
      dateText: spans[0] || '',
      title: h3.replace(/^[^-]+-\s*/, ''),
      sector: h3.split(' - ')[0],
      classe: (h4.match(/Classe:\s*(.*)$/) || [])[1] || '',
      place: spans[1] || '',
      tipo: ((spans[2] || '').match(/Tipo:\s*(.*)$/) || [])[1] || '',
    });
  });
  const last = Math.max(page, ...[...r.text.matchAll(/page=(\d+)/g)].map(m => +m[1]));
  return { items, last };
}

function detailFields(html) {
  const $ = cheerio.load(html);
  $('script,style').remove();
  const lines = $('body').text().split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const want = ['Data', 'ID Gara', 'Regione', 'Luogo', 'Classe', 'Categoria', 'Tipo', 'Categorie ammesse', 'Organizzatore', 'Telefono', 'Email', 'Sito', 'Sito web', 'Iscrizioni'];
  const f = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-zÀ-ú ]+):\s*(.*)$/);
    if (m && want.includes(m[1].trim()) && f[m[1].trim()] === undefined) {
      f[m[1].trim()] = m[2] || (lines[i + 1] && !/:$/.test(lines[i + 1]) ? lines[i + 1] : '');
    }
  }
  // FCI scrive i km con 3 decimali ("4.500" = 4,5 km; "100.000" = 100 km)
  const km = [...new Set((lines.join(' ').match(/KM:\s*[\d.,]+/gi) || []).map(s => {
    const v = parseFloat(s.replace(/KM:\s*/i, '').replace(',', '.'));
    return isNaN(v) ? '' : `${+v.toFixed(1)} km`;
  }).filter(Boolean))];
  const desc = (lines.join(' ').match(/Descrizione:\s*(.{0,400})/) || [])[1] || '';
  const web = $('a[href^="http"]').map((_, a) => $(a).attr('href')).get()
    .filter(h => !/federciclismo|facebook\.com\/sharer|google|apple|instagram\.com\/federciclismo/i.test(h));
  return { f, km: km.join(', '), desc, web };
}

const TYPE_MAP = [
  [/ciclostoric/i, 'ciclostorica'], [/gravel/i, 'gravel'], [/randonn|fondo non/i, 'randonnée / fondo non comp.'],
  [/pedalata|ecol/i, 'pedalata ecologica/turistica'], [/raduno/i, 'raduno cicloturistico'], [/cicloturist/i, 'cicloturistica'],
  [/mtb|fuoristrada|cross|enduro|e-mtb/i, 'MTB non competitiva'],
];
const cleanEmail = e => (e || '').trim().toLowerCase().replace(/\s/g, '');
const cleanPhone = p => (p || '').replace(/[^\d+ /]/g, '').trim();

async function run({ from, to, log = console.log, concurrency = 4 }) {
  const found = [];
  for (const sector of SECTORS) {
    let page = 1, last = 1;
    do {
      const { items, last: l } = await listPage(sector, from, to, page);
      last = l;
      for (const it of items) if (/NON COMPETITIVA/i.test(it.classe)) found.push(it);
      log(`FCI settore ${sector}: pagina ${page}/${last}, non competitive finora ${found.length}`);
      page++;
      await sleep(300);
    } while (page <= last);
  }
  const uniq = [...new Map(found.map(x => [x.id, x])).values()];
  log(`FCI: ${uniq.length} eventi non competitivi, scarico i dettagli...`);
  const events = await pool(uniq, concurrency, async (it) => {
    const r = await fetchText(`${BASE}/race/detail/${it.id}/`);
    const { f, km, desc, web } = detailFields(r.text);
    const luogo = f['Luogo'] || it.place;
    const city = luogo.replace(/\(\w{2}\)\s*$/, '').trim();
    const province = (luogo.match(/\((\w{2})\)\s*$/) || [])[1] || '';
    const date = itDateToIso(f['Data'] || it.dateText) || itDateToIso(it.dateText);
    const tipo = f['Tipo'] || it.tipo;
    const type = (TYPE_MAP.find(([re]) => re.test(tipo + ' ' + it.title)) || [null, 'cicloturistica'])[1];
    return {
      key: eventKey(it.title, city),
      name: it.title.replace(/\s+/g, ' ').trim(),
      discipline: 'ciclismo', type,
      date, year: date ? +date.slice(0, 4) : null,
      date_2026: date && date.startsWith('2026') ? date : undefined,
      city: titleCase(city), province, region: normRegion(f['Regione'] || ''),
      organizer: f['Organizzatore'] || '',
      email: cleanEmail(f['Email']), phone: cleanPhone(f['Telefono']),
      website: web[0] || '',
      contacts_source: (f['Email'] || f['Telefono']) ? `Federciclismo (gara ${it.id})` : '',
      distances: km, description: [tipo, f['Categorie ammesse'], desc].filter(Boolean).join(' · ').slice(0, 600),
      source: 'Federciclismo', source_url: `${BASE}/race/detail/${it.id}/`, source_id: 'fci:' + it.id,
    };
  });
  return events.filter(e => e.date);
}


module.exports = { run };
