// Costruisce i contatti Postino dagli eventi di una lista eventi e li sincronizza.
const { db } = require('./db');
const postino = require('./postino');

function extractEmail(value) {
  const matches = String(value || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  return matches.map(e => e.toLowerCase()).find(e => e.length <= 254) || null;
}

function buildContactsForList(listId) {
  const events = db.prepare(`SELECT e.id, e.name, e.organizer, e.email, e.phone, e.city, e.province, e.region,
      e.discipline, e.type, e.date, e.date_2026, e.website, e.notes, e.description, e.distances, e.source_url, e.excluded
    FROM list_events le JOIN events e ON e.id = le.event_id
    WHERE le.list_id = ? ORDER BY e.name`).all(listId);
  const contacts = [];
  let skippedNoEmail = 0, skippedExcluded = 0;
  for (const ev of events) {
    if (ev.excluded) { skippedExcluded++; continue; }
    const email = extractEmail(ev.email);
    if (!email) { skippedNoEmail++; continue; }
    const date = ev.date_2026 || ev.date || '';
    const description = String(ev.description || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const notes = [
      ev.name ? `Evento: ${ev.name}` : '',
      date ? `Data evento: ${date}` : '',
      ev.type ? `Tipo: ${ev.type}` : '',
      ev.distances ? `Distanze: ${ev.distances}` : '',
      ev.website ? `Sito: ${ev.website}` : '',
      ev.source_url ? `Scheda: ${ev.source_url}` : '',
      description ? `Descrizione: ${description}` : '',
      ev.notes || '',
    ].filter(Boolean).join('\n');
    const custom = { fonte: 'Eventi non competitivi' };
    if (ev.website) custom.sito = ev.website;
    if (ev.province || ev.region) custom.provincia = ev.province || ev.region;
    if (ev.type) custom.tag = ev.type;
    contacts.push({
      email,
      // nome/cognome non sono presenti nei dati evento: fallback richiesto
      firstName: 'Organizzatore',
      lastName: ev.name || 'Evento',
      company: ev.organizer || '',
      event: ev.name || '',
      city: ev.city || '',
      phone: ev.phone || '',
      sport: ev.discipline === 'ciclismo' ? 'CICLISMO' : ev.discipline === 'podismo' ? 'PODISMO' : '',
      discipline: ev.type || '',
      notes,
      custom,
    });
  }
  return { contacts, totalEvents: events.length, skippedNoEmail, skippedExcluded };
}

async function syncListById(listId) {
  const list = db.prepare('SELECT id, name, postino_list_id FROM contact_lists WHERE id = ?').get(listId);
  if (!list) { const e = new Error('Lista non trovata.'); e.status = 404; throw e; }
  const built = buildContactsForList(list.id);
  const summary = await postino.syncList({
    name: list.name,
    previousListId: list.postino_list_id || null,
    contacts: built.contacts,
  });
  db.prepare("UPDATE contact_lists SET postino_list_id = ?, postino_synced_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
    .run(summary.postinoListId, list.id);
  return { ...summary, listId: list.id, ...built };
}

module.exports = { extractEmail, buildContactsForList, syncListById };
