// Raccolta running.life dal browser (il sito blocca le richieste dal server).
// Come si usa: apri https://running.life/calendario-camminate/italia in Chrome,
// premi F12 → Console, incolla tutto questo file e premi Invio.
// Alla fine scarica runninglife-AAAA-MM-GG.json: caricalo dalla dashboard con "Importa raccolta".
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = [], seen = new Set();
  for (let p = 1; p <= 150; p++) {
    const r = await fetch('/calendario-camminate/italia?page=' + p);
    if (r.status !== 200) { await sleep(3000); continue; }
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    let got = 0;
    for (const s of d.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        if (j['@type'] !== 'ItemList') continue;
        for (const it of j.itemListElement) {
          const e = it.item; if (seen.has(e.url)) continue; seen.add(e.url); got++;
          out.push({ name: e.name, url: e.url, date: e.startDate, end: e.endDate, city: e.location?.address?.addressLocality || '',
            region: e.location?.address?.addressRegion || '', lat: e.location?.geo?.latitude, lng: e.location?.geo?.longitude, desc: e.description || '' });
        }
      } catch {}
    }
    console.log(`pagina ${p}: ${got} nuovi, totale ${out.length}`);
    if (!got) break;
    await sleep(250);
  }
  let n = 0;
  for (const e of out) {
    try {
      const r = await fetch(e.url); if (r.status !== 200) { await sleep(3000); continue; }
      const d = new DOMParser().parseFromString(await r.text(), 'text/html');
      const links = [...d.querySelectorAll('a[href^="http"]')].map(a => ({ t: a.textContent.trim(), h: a.href }))
        .filter(l => !/running\.life|gotrail\.run|sharer|intent|whatsapp|mailto/i.test(l.h));
      e.site = (links.find(l => /sito web/i.test(l.t)) || {}).h || '';
      e.fb = (links.find(l => /facebook\.com/i.test(l.h)) || {}).h || '';
      e.dist = (d.querySelector('main')?.innerText.match(/\b\d+(?:[.,]\d+)?\s?km\b/gi) || []).slice(0, 6).join(' ');
    } catch {}
    if (++n % 50 === 0) console.log(`dettagli ${n}/${out.length}`);
    await sleep(200);
  }
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `runninglife-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.appendChild(a); a.click();
  console.log('Fatto:', out.length, 'eventi');
})();
