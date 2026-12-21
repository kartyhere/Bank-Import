'use strict';
(async () => {
  const $ = (id) => document.getElementById(id);
  const api = window.licenseApi;
  // Same theme as the main window (localStorage brc-theme).
  try {
    const t = localStorage.getItem('brc-theme');
    document.documentElement.dataset.theme = t === 'light' || t === 'day' ? 'light' : 'dark';
  } catch { /* dark */ }
  const info = await api.info();

  document.title = `${info.appName}: license key`;
  $('appName').textContent = info.appName;
  $('computer').textContent = info.computer;
  if (info.message) {
    $('notice').textContent = info.message;
    $('notice').hidden = false;
  }
  if (info.contact) $('lead').textContent += ` No key yet? ${info.contact}`;

  const input = $('key');
  document.body.classList.remove('booting');
  input.focus();

  // Groups the key as XXX-XXXX-XXXX-XXXX-XXXX while typing or pasting.
  input.addEventListener('input', () => {
    const flat = input.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 19);
    const parts = [flat.slice(0, 3)];
    for (let i = 3; i < flat.length; i += 4) parts.push(flat.slice(i, i + 4));
    const shaped = parts.filter(Boolean).join('-');
    if (shaped !== input.value) input.value = shaped;
    $('error').hidden = true;
  });

  let busy = false;
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const key = input.value.trim();
    if (!key) {
      showError('Enter your license key.');
      return;
    }
    busy = true;
    $('go').disabled = true;
    $('go').textContent = 'Checking…';
    try {
      const r = await api.activate(key);
      if (r.ok) {
        $('form').hidden = true;
        $('notice').hidden = true;
        const until = r.expiresAt ? new Date(r.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        $('doneText').textContent = `Activated for ${r.holder}${until ? `, until ${until}` : ''}. Opening…`;
        $('done').hidden = false;
        return;
      }
      showError(r.message || 'That key did not work.');
    } catch {
      showError('Something went wrong. Try again.');
    }
    busy = false;
    $('go').disabled = false;
    $('go').textContent = 'Activate';
  });

  function showError(text) {
    $('error').textContent = text;
    $('error').hidden = false;
    input.focus();
    input.select();
  }

  // Check again: asks the server whether a key is already active on this computer, with nothing typed.
  $('recheck').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    $('recheck').disabled = true;
    $('go').disabled = true;
    $('recheck').textContent = 'Checking…';
    $('error').hidden = true;
    try {
      const r = await api.restore();
      if (r.ok) {
        $('form').hidden = true;
        $('notice').hidden = true;
        const until = r.expiresAt ? new Date(r.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        $('doneText').textContent = `This computer's key is active for ${r.holder}${until ? `, until ${until}` : ''}. Opening…`;
        $('done').hidden = false;
        return;
      }
      showError(r.message || 'No license key is active on this computer yet.');
    } catch {
      showError('Something went wrong. Try again.');
    }
    busy = false;
    $('recheck').disabled = false;
    $('go').disabled = false;
    $('recheck').textContent = 'Check again';
  });

  $('copy').addEventListener('click', async () => {
    await api.copyDevice();
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy computer name'; }, 1500);
  });
  $('quit').addEventListener('click', () => api.quit());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.quit();
  });
})();
