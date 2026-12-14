// Arricchimento contatti: visita il sito dell'evento (home + pagina contatti) e la pagina Facebook
// e ricava email e telefoni pubblicati dall'organizzatore.
const cheerio = require('cheerio');
const { fetchText } = require('../lib/util');

const BAD_EMAIL = /(example|sentry|wixpress|domain\.|yourmail|email@|nome@|@sentry|\.png|\.jpe?g|\.gif|\.webp|\.svg|noreply|no-reply|privacy@|gdpr@|dpo@|webmaster@|@2x)/i;
const AGGREGATORS = /(running\.life|gotrail|endu\.net|wedosport|icron|tds-live|mysdam|timingrun|kronoservice|ticketsms|eventbrite|calendariopodismo|podisti\.net|trevisando|google\.|bit\.ly)/i;

const VALID_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
function decodeEntities(s) {
  return s.replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d));
}
function cleanEmails(list) {
  return [...new Set(list.map(e => decodeEntities(String(e)).trim().toLowerCase().replace(/^mailto:/, '').replace(/^[._-]+|[._-]+$/g, '')))]
    .filter(e => VALID_EMAIL.test(e) && !BAD_EMAIL.test(e) && e.length < 60);
}

function extractEmails(html) {
  const out = new Set();
  const decoded = decodeEntities(html).replace(/&#64;|\[at\]|\(at\)| at /gi, '@').replace(/&#46;|\[dot\]|\(dot\)/gi, '.');
  for (const m of decoded.matchAll(/mailto:([^"'?>\s]+)/gi)) out.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of decoded.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) out.add(m[0].toLowerCase());
  return cleanEmails([...out]);
}

function extractPhones($, text) {
  const out = new Set();
  $('a[href^="tel:"]').each((_, a) => out.add($(a).attr('href').replace(/^tel:/i, '').replace(/[^\d+]/g, '')));
  $('a[href*="wa.me/"],a[href*="api.whatsapp.com"]').each((_, a) => { const m = $(a).attr('href').match(/(\d{9,13})/); if (m) out.add('+' + m[1]); });
  // numeri vicino a parole chiave (evita P.IVA, codici, date)
  for (const m of text.matchAll(/(?:tel|telefono|cell|cellulare|mobile|whatsapp|info|contatti)[^0-9+]{0,20}((?:\+39[\s.]?)?(?:3\d{2}|0\d{1,3})[\s./-]?\d{2,4}[\s./-]?\d{3,4}(?:[\s./-]?\d{0,3}))/gi)) {
    out.add(m[1].replace(/[^\d+]/g, ''));
  }
  return [...out].filter(p => p.replace(/\D/g, '').length >= 9 && p.replace(/\D/g, '').length <= 13);
}

function contactLink($, baseUrl) {
  let best = null;
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href'); const t = ($(a).text() + ' ' + href).toLowerCase();
    if (/contatt|contact|chi-siamo|chi siamo|about|info/.test(t) && !/mailto|tel:|facebook|instagram|wa\.me/.test(href)) {
      try { const u = new URL(href, baseUrl); if (u.host === new URL(baseUrl).host && !best) best = u.href; } catch {}
    }
  });
  return best;
}

async function scanPage(url) {
  const r = await fetchText(url, { timeout: 12000, retries: 1 });
  if (!r.text) return null;
  const $ = cheerio.load(r.text);
  $('script:not([type="application/ld+json"]),style,noscript').remove();
  const text = $('body').text().replace(/\s+/g, ' ');
  return {
    $, url: r.url || url,
    emails: extractEmails(r.text),
    phones: extractPhones($, text),
    fb: $('a[href*="facebook.com/"]').map((_, a) => $(a).attr('href')).get().find(h => !/sharer|share\.php|plugins|dialog/.test(h)) || '',
  };
}

// Restituisce { email, phone, facebook, contacts_source } da aggiungere all'evento (solo campi mancanti)
async function enrichOne(ev) {
  const res = { emails: [], phones: [], fb: ev.facebook || '', src: [] };
  const site = ev.website && !AGGREGATORS.test(ev.website) ? ev.website : null;
  if (site) {
    const home = await scanPage(site);
    if (home) {
      res.emails.push(...home.emails); res.phones.push(...home.phones); if (!res.fb && home.fb) res.fb = home.fb;
      if (home.emails.length || home.phones.length) res.src.push(home.url);
      if (!home.emails.length || !home.phones.length) {
        const c = contactLink(home.$, home.url);
        if (c) { const p = await scanPage(c); if (p) { res.emails.push(...p.emails); res.phones.push(...p.phones); if (p.emails.length || p.phones.length) res.src.push(p.url); } }
      }
    }
  }
  // Facebook: la pagina pubblica a volte espone email/telefono nei metadati; senza login spesso no.
  if ((!res.emails.length || !res.phones.length) && res.fb) {
    const p = await scanPage(res.fb.replace('://www.facebook', '://m.facebook'));
    if (p) { res.emails.push(...p.emails.filter(e => !/facebook|fb\.com/.test(e))); if (p.emails.length) res.src.push(res.fb); }
  }
  const domain = site ? new URL(site).host.replace(/^www\./, '') : '';
  const emails = [...new Set(res.emails)].sort((a, b) => (b.endsWith(domain) - a.endsWith(domain)) || (/^info@/.test(b) - /^info@/.test(a)));
  return {
    email: emails.slice(0, 2).join(', '),
    phone: [...new Set(res.phones)].slice(0, 2).join(', '),
    facebook: res.fb || '',
    contacts_source: [...new Set(res.src)].join(' '),
  };
}

module.exports = { enrichOne, extractEmails, cleanEmails };
