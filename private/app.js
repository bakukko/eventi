if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

const $ = s => document.querySelector(s);
let META = null, ROWS = [], SORT = 'date', SEL = null, ACTIVE_KPI = null;
let LISTS = [], SELECTED = new Set(), EDITING_LIST = null, SELECTS_READY = false, POSTINO_READY = false;

const api = (u, o = {}) => fetch(u, { credentials: 'same-origin', ...o, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'eventi', ...(o.headers || {}) } })
  .then(async r => {
    if (r.status === 401) { location.href = '/login'; throw new Error('401'); }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const err = new Error(j.error || String(r.status));
      err.status = r.status;
      throw err;
    }
    return r.json();
  });

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtD = d => d ? new Date(d + 'T12:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const today = () => new Date().toISOString().slice(0, 10);

const ICON = {
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"></rect><path d="M3.5 7.5 12 13l8.5-5.5"></path></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"></path></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"></path></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>',
};

function toast(t, ms = 2400) {
  const e = $('#toast');
  e.textContent = t;
  e.classList.add('show');
  clearTimeout(e._t);
  e._t = setTimeout(() => e.classList.remove('show'), ms);
}

const enduTag = s => s === 'su ENDU' ? '<span class="tag t-si">già su ENDU</span>'
  : s === 'forse' ? '<span class="tag t-forse">forse</span>'
  : s === 'non su ENDU' ? '<span class="tag t-no">non su ENDU</span>'
  : '<span class="tag">da verificare</span>';

function updateSortUI() {
  document.querySelectorAll('thead th[data-s]').forEach(th => {
    if (th.dataset.s === SORT) th.setAttribute('aria-sort', 'ascending');
    else th.removeAttribute('aria-sort');
  });
}

async function loadMeta() {
  META = await api('/api/meta');
  const k = META.kpi;
  const cards = [['Eventi target', k.totale, {}], ['Non su ENDU', k.non_su_endu, { endu: 'non su ENDU' }], ['Forse su ENDU', k.forse, { endu: 'forse' }],
    ['Con contatti', k.con_contatti, { contacts: 'any' }], ['Lavorati', k.lavorati, {}], ['In trattativa', k.in_trattativa, { status: 'In trattativa' }],
    ['Acquisiti', k.acquisiti, { status: 'Acquisito' }], ['Azioni scadute', k.scaduti, { due: '1' }]];
  $('#kpis').innerHTML = cards.map(([l, v], i) => `<button class="kpi${ACTIVE_KPI === i ? ' active' : ''}" type="button" data-i="${i}"><b>${v ?? 0}</b><span>${l}</span></button>`).join('');
  $('#kpis').querySelectorAll('.kpi').forEach(el => el.onclick = () => {
    ACTIVE_KPI = +el.dataset.i;
    $('#kpis').querySelectorAll('.kpi').forEach(x => x.classList.toggle('active', x === el));
    const f = cards[el.dataset.i][2];
    $('#fEndu').value = f.endu || ''; $('#fCont').value = f.contacts || ''; $('#fStatus').value = f.status || ''; $('#fDue').checked = !!f.due;
    load();
  });
  if (!SELECTS_READY) {
    $('#fStatus').innerHTML += META.statuses.map(s => `<option>${esc(s)}</option>`).join('');
    $('#fReg').innerHTML += META.regions.map(r => `<option value="${esc(r.region)}">${esc(r.region)} (${r.n})</option>`).join('');
    $('#fMonth').innerHTML += ['gen','feb','mar','apr','mag','giu','lug','ago','set','ott','nov','dic'].map((m, i) => `<option value="${String(i + 1).padStart(2, '0')}">${m}</option>`).join('');
    SELECTS_READY = true;
  }
}

function params() {
  const p = new URLSearchParams({ q: $('#fQ').value, discipline: $('#fDisc').value, region: $('#fReg').value, month: $('#fMonth').value,
    endu: $('#fEndu').value, status: $('#fStatus').value, contacts: $('#fCont').value, list: $('#fList').value, sort: SORT });
  if ($('#fDue').checked) p.set('due', '1');
  if ($('#fExcl').checked) p.set('excluded', '1');
  for (const [k, v] of [...p]) if (!v) p.delete(k);
  return p;
}

async function load() {
  const { total, rows } = await api('/api/events?' + params());
  ROWS = rows;
  $('#count').textContent = `${total} event${total === 1 ? 'o' : 'i'}`;
  updateSortUI();
  const t = today();
  if (!rows.length) {
    $('#tb').innerHTML = '<tr><td class="empty" colspan="9">Nessun evento corrisponde ai filtri selezionati.</td></tr>';
    updateSelUI();
    return;
  }
  $('#tb').innerHTML = rows.map(r => `<tr data-id="${r.id}" class="${r.id === SEL ? 'sel' : ''}${SELECTED.has(r.id) ? ' marked' : ''}">
    <td class="check-col"><input type="checkbox" class="row-check" data-id="${r.id}" aria-label="Seleziona ${esc(r.name)}" ${SELECTED.has(r.id) ? 'checked' : ''}></td>
    <td><div class="date-main">${fmtD(r.date_2026 || r.date)}</div>${r.date_2026 && r.date !== r.date_2026 ? `<small class="date-next">prossima: ${fmtD(r.date)}</small>` : ''}</td>
    <td class="name">${esc(r.name)}${r.organizer ? `<br><small>${esc(r.organizer)}</small>` : ''}${r.excluded ? `<br><small>escluso: ${esc(r.excluded_reason)}</small>` : ''}${r.list_names ? `<br><small class="list-note">Liste: ${esc(r.list_names)}</small>` : ''}</td>
    <td>${esc(r.city)}${r.province ? ` (${esc(r.province)})` : ''}<br><small>${esc(r.region)}</small></td>
    <td><span class="tag ${r.discipline === 'ciclismo' ? 't-cic' : 't-pod'}">${esc(r.discipline)}</span><br><small>${esc(r.type)}</small></td>
    <td class="ico">${r.email ? `<a href="mailto:${esc(r.email.split(',')[0])}" title="${esc(r.email)}" aria-label="Email: ${esc(r.email)}">${ICON.mail}</a>` : ''}${r.phone ? `<a href="tel:${esc(r.phone.split(',')[0])}" title="${esc(r.phone)}" aria-label="Telefono: ${esc(r.phone)}">${ICON.phone}</a>` : ''}${r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener" title="${esc(r.website)}" aria-label="Sito web">${ICON.globe}</a>` : ''}${r.facebook ? `<a href="${esc(r.facebook)}" target="_blank" rel="noopener" title="Facebook" aria-label="Facebook">f</a>` : ''}</td>
    <td>${r.endu_url && r.endu_status !== 'non su ENDU' ? `<a href="${esc(r.endu_url)}" target="_blank" rel="noopener">${enduTag(r.endu_status)}</a>` : enduTag(r.endu_status)}</td>
    <td><select data-f="status" aria-label="Stato trattativa">${META.statuses.map(s => `<option ${s === r.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></td>
    <td>${r.next_action_date ? `<span class="${r.next_action_date <= t ? 'due' : 'date-main'}">${fmtD(r.next_action_date)}</span><br>` : ''}<small>${esc(r.next_action)}</small></td>
  </tr>`).join('');
  updateSelUI();
}

$('#tb').addEventListener('change', async e => {
  if (e.target.classList.contains('row-check')) {
    const id = +e.target.dataset.id;
    if (e.target.checked) SELECTED.add(id); else SELECTED.delete(id);
    updateSelUI();
    return;
  }
  if (e.target.dataset.f !== 'status') return;
  const id = e.target.closest('tr').dataset.id;
  await api('/api/events/' + id, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) });
  toast('Stato aggiornato'); loadMeta();
});
$('#selAll').addEventListener('change', e => {
  for (const r of ROWS) { if (e.target.checked) SELECTED.add(r.id); else SELECTED.delete(r.id); }
  updateSelUI();
});
$('#tb').addEventListener('click', e => { const td = e.target.closest('td.name'); if (td) openPanel(+td.parentElement.dataset.id); });
document.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => { SORT = th.dataset.s; load(); });
let deb; ['#fQ'].forEach(s => $(s).addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(load, 250); }));
['#fDisc', '#fReg', '#fMonth', '#fEndu', '#fStatus', '#fCont', '#fList', '#fDue', '#fExcl'].forEach(s => $(s).addEventListener('change', load));

$('#bResetFilters').onclick = () => {
  for (const id of ['#fQ', '#fDisc', '#fReg', '#fMonth', '#fEndu', '#fStatus', '#fCont', '#fList']) $(id).value = '';
  $('#fDue').checked = false;
  $('#fExcl').checked = false;
  ACTIVE_KPI = null;
  document.querySelectorAll('.kpi.active').forEach(el => el.classList.remove('active'));
  load();
};

function closePanel() {
  $('#panel').classList.remove('open');
  $('#scrim').classList.remove('show');
  document.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
  SEL = null;
}
$('#scrim').addEventListener('click', closePanel);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#panel').classList.contains('open')) closePanel(); });

async function openPanel(id) {
  SEL = id;
  document.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
  document.querySelector(`tr[data-id="${id}"]`)?.classList.add('sel');
  const ev = await api('/api/events/' + id);
  const f = (k, l, type = 'text') => `<label>${l}<input data-k="${k}" type="${type}" value="${esc(ev[k])}"></label>`;
  $('#panel').innerHTML = `
    <div class="hd">
      <h2>${esc(ev.name)}<small class="mute">${fmtD(ev.date_2026 || ev.date)} · ${esc(ev.city)} ${ev.province ? '(' + esc(ev.province) + ')' : ''} · ${esc(ev.region)}</small></h2>
      <button class="btn icon-btn" id="bClose" type="button" aria-label="Chiudi pannello" title="Chiudi">${ICON.close}</button>
    </div>
    <section><h3>Trattativa</h3>
      <div class="grid2">
        <label>Stato<select data-k="status">${META.statuses.map(s => `<option ${s === ev.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        <label>Priorità<select data-k="priority">${['', 'Alta', 'Media', 'Bassa'].map(s => `<option value="${esc(s)}" ${s === (ev.priority || '') ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        ${f('next_action', 'Prossima azione')}${f('next_action_date', 'Entro il', 'date')}
      </div>
      <div class="full"><label>Note<textarea data-k="notes" rows="3">${esc(ev.notes)}</textarea></label></div>
    </section>
    <section><h3>Registra contatto</h3>
      <div class="grid2">
        <label>Data<input id="aDate" type="date" value="${today()}"></label>
        <label>Canale<select id="aCh"><option>Email</option><option>Telefono</option><option>WhatsApp</option><option>Videocall</option><option>Facebook</option><option>Di persona</option><option>Altro</option></select></label>
        <label>Esito<select id="aOut"><option>Inviato</option><option>Nessuna risposta</option><option>Risposto</option><option>Richiamare</option><option>Interessato</option><option>Non interessato</option><option>Accordo</option></select></label>
        <label>Nuovo stato<select id="aSt"><option value="">(invariato)</option>${META.statuses.map(s => `<option>${esc(s)}</option>`).join('')}</select></label>
      </div>
      <div class="full"><textarea id="aNote" rows="2" placeholder="Cosa vi siete detti"></textarea></div>
      <p><button class="btn pri" id="bAct" type="button">Aggiungi al registro</button></p>
      ${ev.activities.map(a => `<div class="act"><b>${fmtD(a.date)} · ${esc(a.channel)} · ${esc(a.outcome)}</b><a href="#" data-del="${a.id}" class="mute">elimina</a><br>${esc(a.note)}</div>`).join('') || '<p class="mute">Nessun contatto registrato.</p>'}
    </section>
    <section><h3>Contatti</h3>
      <div class="grid2">${f('organizer', 'Organizzatore')}${f('email', 'Email')}${f('phone', 'Telefono')}${f('website', 'Sito')}${f('facebook', 'Facebook')}</div>
      <p class="mute">Fonte contatti: ${esc(ev.contacts_source) || '—'}</p>
    </section>
    <section><h3>Liste contatti</h3>
      ${LISTS.length
        ? `<div class="panel-lists">${LISTS.map(l => `<label class="opt"><input type="checkbox" data-list="${l.id}" ${ev.lists.some(x => x.id === l.id) ? 'checked' : ''}> ${esc(l.name)} <span class="mute">(${l.n})</span></label>`).join('')}</div>`
        : '<p class="mute">Nessuna lista creata. Creane una da <strong>Liste contatti</strong> o selezionando eventi in tabella.</p>'}
    </section>
    <section><h3>ENDU</h3>
      <div class="grid2"><label>Stato su ENDU<select data-k="endu_status">${['da verificare', 'non su ENDU', 'forse', 'su ENDU'].map(s => `<option ${s === ev.endu_status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label></div>
      <p>${ev.endu_name ? `Corrispondenza trovata: <a href="${esc(ev.endu_url)}" target="_blank" rel="noopener">${esc(ev.endu_name)}</a> (punteggio ${ev.endu_score})` : '<span class="mute">Nessuna corrispondenza su ENDU.</span>'}</p>
    </section>
    <section><h3>Evento</h3>
      <p>${esc(ev.discipline)} · ${esc(ev.type)} ${ev.distances ? '· ' + esc(ev.distances) : ''}</p>
      <p class="mute">${esc(ev.description)}</p>
      <p class="links">${ev.source_url ? `<a href="${esc(ev.source_url)}" target="_blank" rel="noopener">Scheda su ${esc(ev.source)}</a>` : ''}${ev.website ? `<a href="${esc(ev.website)}" target="_blank" rel="noopener">Sito evento</a>` : ''}</p>
      <label class="chip"><input type="checkbox" data-k="excluded" ${ev.excluded ? 'checked' : ''}> Escludi dalla lista ${ev.excluded_reason ? '(' + esc(ev.excluded_reason) + ')' : ''}</label>
    </section>`;
  $('#panel').classList.add('open');
  $('#scrim').classList.add('show');
  $('#bClose').onclick = closePanel;
  $('#panel').querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', async () => {
    const v = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value;
    const body = { [el.dataset.k]: v };
    if (el.dataset.k === 'excluded' && v) body.excluded_reason = 'Escluso a mano';
    await api('/api/events/' + id, { method: 'PATCH', body: JSON.stringify(body) });
    toast('Salvato'); load(); loadMeta();
  }));
  $('#bAct').onclick = async () => {
    await api(`/api/events/${id}/activities`, { method: 'POST', body: JSON.stringify({ date: $('#aDate').value, channel: $('#aCh').value, outcome: $('#aOut').value, note: $('#aNote').value, status: $('#aSt').value || undefined }) });
    toast('Contatto registrato'); openPanel(id); load(); loadMeta();
  };
  $('#panel').querySelectorAll('[data-del]').forEach(a => a.onclick = async e => { e.preventDefault(); await api('/api/activities/' + a.dataset.del, { method: 'DELETE' }); openPanel(id); });
  $('#panel').querySelectorAll('[data-list]').forEach(el => el.addEventListener('change', async () => {
    const lid = +el.dataset.list;
    try {
      if (el.checked) await api(`/api/lists/${lid}/events`, { method: 'POST', body: JSON.stringify({ eventIds: [id] }) });
      else await api(`/api/lists/${lid}/events/${id}`, { method: 'DELETE' });
      toast('Liste aggiornate'); await Promise.all([loadLists(), load()]);
    } catch (ex) { el.checked = !el.checked; toast(ex.message || 'Errore'); }
  }));
}

$('#bCsv').onclick = () => location.href = '/api/export.csv?' + params();
$('#bRun').onclick = () => { dlgRun.showModal(); refreshLog(); };
$('#bLog').onclick = () => refreshLog();
async function refreshLog() { $('#log').textContent = await fetch('/api/run/log', { headers: { 'X-Requested-With': 'eventi' } }).then(r => r.text()) || '(nessun log)'; }
$('#bGo').onclick = async () => {
  const steps = [...dlgRun.querySelectorAll('input:checked')].map(i => i.value);
  const r = await api('/api/run', { method: 'POST', body: JSON.stringify({ steps }) });
  toast(r.started ? 'Aggiornamento avviato' : 'Un aggiornamento è già in corso'); setTimeout(refreshLog, 1500);
};
$('#bImport').onclick = () => dlgImport.showModal();
$('#bDoImport').onclick = async () => {
  const f = $('#fileImp').files[0]; if (!f) return;
  const r = await api('/api/import', { method: 'POST', body: await f.text() });
  dlgImport.close(); toast(r.started ? 'Import avviato: i dati compariranno tra qualche minuto' : 'Un aggiornamento è già in corso');
};

loadMeta().then(load);
loadLists().catch(() => {});

$('#bCloseRun').onclick = () => dlgRun.close();
$('#bCloseImp').onclick = () => dlgImport.close();
$('#bLogout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.href = '/login'; };

// Profilo: cambio password
const dlgProfile = document.getElementById('dlgProfile');
const fPwd = document.getElementById('fPwd');
const pwdErr = document.getElementById('pwdErr');
const bSavePwd = document.getElementById('bSavePwd');

$('#bProfile').onclick = () => {
  fPwd.reset();
  pwdErr.textContent = '';
  $('#pwdUser').textContent = '…';
  dlgProfile.showModal();
  $('#pwdCur').focus();
  api('/api/me').then(j => { $('#pwdUser').textContent = j.username; })
    .catch(e => { pwdErr.textContent = e.message || 'Impossibile leggere il profilo'; });
};
document.getElementById('bCloseProfile').onclick = () => dlgProfile.close();
fPwd.addEventListener('input', () => { if (pwdErr.textContent) pwdErr.textContent = ''; });
fPwd.addEventListener('submit', async e => {
  e.preventDefault();
  pwdErr.textContent = '';
  const cur = $('#pwdCur').value;
  const n1 = $('#pwdNew').value;
  const n2 = $('#pwdRep').value;
  if (!cur) { pwdErr.textContent = 'Inserisci la password attuale.'; $('#pwdCur').focus(); return; }
  if (n1.length < 12) { pwdErr.textContent = 'La nuova password deve avere almeno 12 caratteri.'; $('#pwdNew').focus(); return; }
  if (n1 !== n2) { pwdErr.textContent = 'Le due nuove password non coincidono.'; $('#pwdRep').focus(); return; }
  if (n1 === cur) { pwdErr.textContent = 'La nuova password deve essere diversa da quella attuale.'; $('#pwdNew').focus(); return; }
  bSavePwd.disabled = true;
  const label = bSavePwd.textContent;
  bSavePwd.textContent = 'Salvataggio…';
  try {
    await api('/api/account/password', { method: 'POST', body: JSON.stringify({ current: cur, next: n1 }) });
    fPwd.reset();
    dlgProfile.close();
    toast('Password aggiornata');
  } catch (ex) {
    pwdErr.textContent = ex.message || 'Errore nel cambio password';
  }
  bSavePwd.disabled = false;
  bSavePwd.textContent = label;
});

// ---------- Liste di contatti ----------
function updateSelUI() {
  const boxes = [...document.querySelectorAll('.row-check')];
  boxes.forEach(b => {
    const on = SELECTED.has(+b.dataset.id);
    b.checked = on;
    b.closest('tr').classList.toggle('marked', on);
  });
  const all = boxes.length && boxes.every(b => b.checked);
  const some = boxes.some(b => b.checked);
  const sa = $('#selAll');
  sa.checked = !!all;
  sa.indeterminate = !all && some;
  const n = SELECTED.size;
  $('#selCount').textContent = `${n} selett${n === 1 ? 'o' : 'i'}`;
  $('#selbar').classList.toggle('show', n > 0);
}

function renderListSelects() {
  const f = $('#fList');
  const cur = f.value;
  f.innerHTML = '<option value="">Tutte le liste</option><option value="none">Senza lista</option>' +
    LISTS.map(l => `<option value="${l.id}">${esc(l.name)} (${l.n})</option>`).join('');
  f.value = [...f.options].some(o => o.value === cur) ? cur : '';
  const s = $('#selList');
  const curS = s.value;
  s.innerHTML = '<option value="">Scegli una lista…</option>' +
    LISTS.map(l => `<option value="${l.id}">${esc(l.name)} (${l.n})</option>`).join('');
  s.value = curS && [...s.options].some(o => o.value === curS) ? curS : '';
}

function renderListsDialog() {
  const body = $('#listsBody');
  if (!LISTS.length) { body.innerHTML = '<p class="mute lists-empty">Nessuna lista ancora creata. Usa "Nuova lista" per iniziare.</p>'; return; }
  body.innerHTML = LISTS.map(l => `<div class="list-row" data-id="${l.id}">
    <span class="list-name">${esc(l.name)}${l.postino_list_id ? ` <span class="tag t-si list-postino" title="Sincronizzata con Postino${l.postino_synced_at ? ' · ' + esc(l.postino_synced_at) : ''}">Postino</span>` : ''}</span>
    <span class="list-count" title="Eventi nella lista">${l.n}</span>
    <button class="btn" type="button" data-act="filter">Filtra</button>
    ${POSTINO_READY ? `<button class="btn" type="button" data-act="postino" title="Crea o aggiorna questa lista nella webapp Postino">${l.postino_list_id ? 'Aggiorna Postino' : 'Crea in Postino'}</button>` : ''}
    <button class="btn" type="button" data-act="rename">Rinomina</button>
    <button class="btn" type="button" data-act="delete">Elimina</button>
  </div>`).join('');
}

async function loadLists() {
  const { lists, postinoConfigured } = await api('/api/lists');
  LISTS = lists;
  POSTINO_READY = !!postinoConfigured;
  renderListSelects();
  renderListsDialog();
}

async function addSelectedToList(listId) {
  const ids = [...SELECTED];
  if (!ids.length) return;
  const list = LISTS.find(l => l.id === listId);
  const r = await api(`/api/lists/${listId}/events`, { method: 'POST', body: JSON.stringify({ eventIds: ids }) });
  if (r.added === 0) toast(`Gli eventi selezionati erano già in "${list ? list.name : 'lista'}"`);
  else toast(`${r.added} event${r.added === 1 ? 'o aggiunto' : 'i aggiunti'} a "${list ? list.name : 'lista'}"`);
  SELECTED.clear();
  updateSelUI();
  await Promise.all([loadLists(), load()]);
}

function openNewList(list) {
  EDITING_LIST = list ? list.id : null;
  $('#newListTitle').textContent = list ? 'Rinomina lista' : 'Nuova lista';
  $('#bNewListSubmit').textContent = list ? 'Salva' : 'Crea';
  $('#newListName').value = list ? list.name : '';
  $('#newListErr').textContent = '';
  $('#newListHint').textContent = list ? '' : (SELECTED.size
    ? `La lista verrà creata e ${SELECTED.size} event${SELECTED.size === 1 ? 'o' : 'i'} selezionat${SELECTED.size === 1 ? 'o' : 'i'} vi verranno aggiunti subito.`
    : 'Potrai aggiungere eventi selezionandoli dalla tabella.');
  $('#dlgNewList').showModal();
  $('#newListName').focus();
  $('#newListName').select();
}

$('#bLists').onclick = async () => {
  try { await loadLists(); } catch (e) { toast(e.message || 'Errore nel caricamento liste'); }
  $('#dlgLists').showModal();
};
document.getElementById('bCloseLists').onclick = () => $('#dlgLists').close();
document.getElementById('bNewListFromDlg').onclick = () => openNewList(null);
document.getElementById('bCancelNewList').onclick = () => $('#dlgNewList').close();
document.getElementById('fNewList').addEventListener('input', () => { if ($('#newListErr').textContent) $('#newListErr').textContent = ''; });

document.getElementById('fNewList').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#newListErr');
  err.textContent = '';
  const name = $('#newListName').value.replace(/\s+/g, ' ').trim();
  if (!name) { err.textContent = 'Inserisci un nome per la lista.'; $('#newListName').focus(); return; }
  if (name.length > 80) { err.textContent = 'Il nome può avere al massimo 80 caratteri.'; return; }
  const btn = $('#bNewListSubmit');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Salvataggio…';
  const pending = SELECTED.size;
  const wasEditing = !!EDITING_LIST;
  try {
    const saved = wasEditing
      ? await api('/api/lists/' + EDITING_LIST, { method: 'PATCH', body: JSON.stringify({ name }) })
      : await api('/api/lists', { method: 'POST', body: JSON.stringify({ name }) });
    $('#dlgNewList').close();
    if (wasEditing) {
      toast('Lista rinominata');
      await Promise.all([loadLists(), load()]);
    } else {
      await loadLists();
      if (pending) {
        await addSelectedToList(saved.id);
        toast(`Lista "${saved.name}" creata con ${pending} event${pending === 1 ? 'o' : 'i'}`);
      } else {
        toast(`Lista "${saved.name}" creata`);
      }
    }
  } catch (ex) {
    err.textContent = ex.message || 'Errore';
  }
  btn.disabled = false;
  btn.textContent = label;
});

document.getElementById('listsBody').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = +btn.closest('.list-row').dataset.id;
  const list = LISTS.find(l => l.id === id);
  if (!list) return;
  if (btn.dataset.act === 'filter') {
    $('#fList').value = String(id);
    $('#dlgLists').close();
    load();
  } else if (btn.dataset.act === 'rename') {
    openNewList(list);
  } else if (btn.dataset.act === 'delete') {
    if (!confirm(`Eliminare la lista "${list.name}"? Gli eventi non verranno eliminati.`)) return;
    try {
      await api('/api/lists/' + id, { method: 'DELETE' });
      if ($('#fList').value === String(id)) $('#fList').value = '';
      toast('Lista eliminata');
      await Promise.all([loadLists(), load()]);
    } catch (ex) { toast(ex.message || 'Errore'); }
  } else if (btn.dataset.act === 'postino') {
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Invio…';
    try {
      const r = await api(`/api/lists/${id}/postino`, { method: 'POST' });
      const parts = [];
      if (r.createdList) parts.push('lista creata');
      parts.push(`${r.createdContacts} nuovi contatti`);
      if (r.updatedExisting) parts.push(`${r.updatedExisting} aggiornati`);
      if (r.addedExisting) parts.push(`${r.addedExisting} aggiunti alla lista`);
      if (r.alreadyInList) parts.push(`${r.alreadyInList} già presenti`);
      if (r.skippedNoEmail) parts.push(`${r.skippedNoEmail} senza email`);
      if (r.skippedExcluded) parts.push(`${r.skippedExcluded} esclusi`);
      if (r.failures?.length) parts.push(`${r.failures.length} errori`);
      toast(`Postino: ${parts.join(', ')}`, 6000);
      await loadLists();
    } catch (ex) {
      toast(`Postino: ${ex.message || 'errore'}`, 5000);
      btn.disabled = false;
      btn.textContent = prev;
    }
  }
});

$('#bAddToList').onclick = async () => {
  if (!LISTS.length) { openNewList(null); return; }
  const v = $('#selList').value;
  if (!v) { toast('Scegli una lista di destinazione'); $('#selList').focus(); return; }
  try { await addSelectedToList(+v); }
  catch (ex) { toast(ex.message || 'Errore'); }
};
$('#bSelNewList').onclick = () => openNewList(null);
$('#bSelClear').onclick = () => { SELECTED.clear(); updateSelUI(); };
