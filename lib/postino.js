// Client minimale per la webapp Postino (API RPC protetta da password + sessione).
// Solo lato server: le credenziali restano nelle variabili d'ambiente del container.
let cachedCookie = null;

function baseUrl() {
  return String(process.env.POSTINO_URL || '').replace(/\/+$/, '');
}
function password() {
  return String(process.env.POSTINO_PASSWORD || '');
}
function configured() {
  return Boolean(baseUrl() && password());
}
function fail(message, status = 502) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function sessionFrom(res) {
  const raw = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')];
  return raw.filter(Boolean)
    .map(c => String(c).split(';')[0].trim())
    .filter(c => c.startsWith('postino_session='))
    .join('; ');
}

async function login(base, pw) {
  let res;
  try {
    res = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ password: pw }).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw fail('Postino non raggiungibile.');
  }
  await res.arrayBuffer().catch(() => {});
  if (res.status === 429) throw fail('Postino: troppi tentativi di accesso, riprova più tardi.', 503);
  if (res.status !== 303 && res.status !== 302) {
    throw fail('Accesso a Postino non riuscito: controlla POSTINO_PASSWORD.');
  }
  const cookie = sessionFrom(res);
  if (!cookie) throw fail('Postino non ha restituito una sessione valida.');
  return cookie;
}

async function rpc(channel, args = []) {
  const base = baseUrl();
  const pw = password();
  if (!base || !pw) throw fail('Integrazione Postino non configurata (POSTINO_URL / POSTINO_PASSWORD).', 503);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!cachedCookie) cachedCookie = await login(base, pw);
    let res;
    try {
      res = await fetch(`${base}/api/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Postino-Request': '1',
          'Cookie': cachedCookie,
        },
        body: JSON.stringify({ path: channel, args }),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw fail('Postino non raggiungibile.');
    }
    if (res.status === 401) {
      cachedCookie = null;
      await res.arrayBuffer().catch(() => {});
      if (attempt === 0) continue;
      throw fail('Sessione Postino rifiutata.');
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(j.error || `Postino ha risposto con errore ${res.status}.`);
    return j.result;
  }
  throw fail('Operazione Postino non riuscita.');
}

/**
 * Crea/aggiorna la lista su Postino e aggiunge i contatti (per email).
 * I contatti già presenti in rubrica non vengono sovrascritti: vengono solo
 * aggiunti alla lista, preservando le altre liste a cui appartengono.
 */
async function syncList({ name, previousListId, contacts }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw fail('Nome lista mancante.', 400);
  const lists = await rpc('contacts:lists') || [];
  let target = previousListId ? lists.find(l => l.id === previousListId) : null;
  if (!target) target = lists.find(l => String(l.name || '').trim().toLowerCase() === cleanName.toLowerCase());
  let createdList = false;
  if (!target) {
    target = await rpc('contacts:create-list', [cleanName, 'Creata dalla dashboard Eventi non competitivi']);
    createdList = true;
  } else if (target.name !== cleanName) {
    try {
      const updated = await rpc('contacts:update-list', [target.id, { name: cleanName, notes: target.notes || '' }]);
      if (updated) target = updated;
    } catch {
      // il rinomino non è essenziale per la sincronizzazione
    }
  }

  const all = await rpc('contacts:list', [{}]) || [];
  const byEmail = new Map();
  for (const c of all) {
    if (c.email) byEmail.set(String(c.email).toLowerCase(), c);
    for (const extra of c.emails || []) {
      if (extra && extra.email) byEmail.set(String(extra.email).toLowerCase(), c);
    }
  }

  let createdContacts = 0, updatedExisting = 0, addedExisting = 0, alreadyInList = 0;
  const failures = [];
  const seen = new Set();

  for (const raw of contacts) {
    const email = String(raw.email || '').trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    try {
      let contact = byEmail.get(email);
      if (!contact) {
        const input = { ...raw, email, listIds: [target.id] };
        contact = await rpc('contacts:create', [input]);
        createdContacts++;
        if (contact) byEmail.set(String(contact.email || email).toLowerCase(), contact);
      } else {
        // Completa i campi mancanti senza sovrascrivere quelli già compilati in Postino
        const patch = { email: contact.email || email };
        let dirty = false;
        for (const field of ['firstName', 'lastName', 'company', 'event', 'sport', 'discipline', 'city', 'phone', 'notes']) {
          const want = String(raw[field] ?? '').trim();
          const cur = String(contact[field] ?? '').trim();
          if (want && !cur) { patch[field] = want; dirty = true; }
        }
        const curCustom = contact.custom && typeof contact.custom === 'object' ? contact.custom : {};
        const merged = { ...curCustom };
        let customDirty = false;
        for (const [key, value] of Object.entries(raw.custom || {})) {
          const val = String(value ?? '').trim();
          if (val && !String(curCustom[key] ?? '').trim()) { merged[key] = val; customDirty = true; }
        }
        if (customDirty) { patch.custom = merged; dirty = true; }
        if (dirty) {
          const updated = await rpc('contacts:update', [contact.id, patch]);
          updatedExisting++;
          if (updated) contact = updated;
        }
        const listIds = (contact.lists || []).map(l => l.id);
        if (!listIds.includes(target.id)) {
          await rpc('contacts:set-lists', [contact.id, [...listIds, target.id]]);
          addedExisting++;
        } else {
          alreadyInList++;
        }
      }
    } catch (e) {
      failures.push({ email, error: e.message || 'Errore' });
    }
  }

  return {
    postinoListId: target.id,
    listName: cleanName,
    createdList,
    createdContacts,
    updatedExisting,
    addedExisting,
    alreadyInList,
    failures,
    contactsProcessed: seen.size,
  };
}

module.exports = { configured, rpc, syncList };
