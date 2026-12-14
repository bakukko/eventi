document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = document.getElementById('err');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try {
    const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'eventi' },
      body: JSON.stringify({ username: f.username.value, password: f.password.value, code: f.code.value }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) location.href = '/'; else { err.textContent = j.error || 'Accesso non riuscito'; f.password.value = ''; f.code.value = ''; }
  } catch { err.textContent = 'Errore di rete'; }
  f.querySelector('button').disabled = false;
});
