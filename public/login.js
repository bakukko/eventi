if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

const form = document.getElementById('f');
const err = document.getElementById('err');
const btn = form.querySelector('button');
const codeInput = form.code;

form.addEventListener('input', () => { if (err.textContent) err.textContent = ''; });

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
});

form.addEventListener('submit', async e => {
  e.preventDefault();
  err.textContent = '';
  if (!form.username.value.trim() || !form.password.value) {
    err.textContent = 'Inserisci utente e password.';
    return;
  }
  if (!/^\d{6}$/.test(codeInput.value)) {
    err.textContent = 'Il codice 2FA deve avere 6 cifre.';
    codeInput.focus();
    return;
  }
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Accesso…';
  try {
    const r = await fetch('/api/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'eventi' },
      body: JSON.stringify({ username: form.username.value.trim(), password: form.password.value, code: codeInput.value })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { location.href = '/'; return; }
    err.textContent = j.error || 'Accesso non riuscito';
    form.password.value = '';
    codeInput.value = '';
    form.password.focus();
  } catch {
    err.textContent = 'Errore di rete: riprova.';
  }
  btn.disabled = false;
  btn.textContent = label;
});
