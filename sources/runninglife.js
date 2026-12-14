// Fonte podismo: calendario camminate di running.life.
// Il sito blocca le richieste dai server (Cloudflare), quindi la raccolta si fa dal browser
// con harvest-runninglife.js e qui si importa il file JSON prodotto.
const fs = require('node:fs');
const { eventKey, normRegion, titleCase, REGIONI_IT } = require('../lib/util');

// Tutto ciò che indica una parte competitiva (dopo aver tolto "non competitiva/o", "non agonistica")
const COMPETITIVE = /\b(gara|gare|competitiv\w*|agonistic\w*|fidal|classifica|cronometr\w*|chip|mezza maratona|half marathon|maratona|marathon|campionato|trofeo fidal|tesserat\w*|runcard|skyrace|sky race|trail running|corsa in montagna)\b/i;

function isFullyNonCompetitive(e) {
  const text = `${e.name} ${e.desc || ''}`.toLowerCase()
    .replace(/non[- ]competitiv\w*/g, ' ').replace(/non[- ]agonistic\w*/g, ' ').replace(/ludico[- ]motori\w*/g, ' ')
    .replace(/pacc\w* gara|maglia gara|gara di solidariet\w*/g, ' ');
  // trail, race, ultra, vertical: quasi sempre gare (con eventuale camminata abbinata)
  if (/\b(trail|race|ultra|vertical|sky ?race|ecomaratona)\b/i.test(e.name)) return false;
  return !COMPETITIVE.test(text);
}

const IVV = /\b(fiasp|i\.?\s?v\.?\s?v\.?|vidimazion\w*|piede alato)\b/i;

function typeOf(e) {
  const t = `${e.name} ${e.desc}`.toLowerCase();
  if (/nordic/.test(t)) return 'nordic walking';
  if (/trail|sentier|montagn/.test(t)) return 'camminata/corsa in natura';
  if (/notturn|fiaccolat/.test(t)) return 'camminata/corsa notturna';
  if (/benefic|solidariet|onlus|raccolta fondi/.test(t)) return 'camminata/corsa benefica';
  if (/color|fun run|babbo|elfi|befana|christmas|natale/.test(t)) return 'fun run / evento a tema';
  if (/marcia|camminat|passeggiat|walk/.test(t)) return 'camminata ludico-motoria';
  return 'corsa/camminata non competitiva';
}

function fromFile(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.out || raw.events || [];
  return list.filter(e => e && e.name && e.date).map(e => {
    const nonComp = isFullyNonCompetitive(e);
    const ivv = IVV.test(e.desc || '') || /fiaspitalia/i.test(e.site || '');
    let host = ''; try { host = new URL(e.site).host; } catch {}
    const estero = (e.region && !REGIONI_IT.has(normRegion(e.region))) || /\.(ch|at|fr|de|si|li)$/i.test(host);
    return {
      key: eventKey(e.name, e.city),
      name: e.name.trim(),
      discipline: 'podismo', type: typeOf(e),
      date: e.date, date_end: e.end && e.end !== e.date ? e.end : undefined,
      year: +e.date.slice(0, 4), date_2026: e.date.startsWith('2026') ? e.date : undefined,
      city: titleCase(e.city), region: normRegion(e.region), lat: e.lat ?? null, lng: e.lng ?? null,
      website: e.site || '', facebook: e.fb || '',
      distances: e.dist || '', description: (e.desc || '').slice(0, 600),
      source: 'running.life', source_url: e.url, source_id: 'rl:' + e.url.split('/').pop(),
      is_fiasp: ivv ? 1 : 0,
      excluded: !nonComp || ivv || estero ? 1 : 0,
      excluded_reason: estero ? 'Fuori Italia' : ivv ? 'FIASP / IVV' : (!nonComp ? 'Evento con parte competitiva' : ''),
    };
  });
}

module.exports = { fromFile, isFullyNonCompetitive };
