'use strict';
// Sign-in window: set up (new computer), sign in (every start) and reset a forgotten password with the license key.
(async () => {
  const $ = (id) => document.getElementById(id);
  const api = window.loginApi;

  // Same theme as the main window (kept in localStorage brc-theme by the main window).
  try {
    const t = localStorage.getItem('brc-theme');
    document.documentElement.dataset.theme = t === 'light' || t === 'day' ? 'light' : 'dark';
  } catch { /* dark */ }

  const info = await api.info();
  document.title = `${info.appName}: sign in`;
  $('appName').textContent = info.appName;
  $('computer').textContent = info.computer;

  let mode = info.mode; // 'setup' | 'signin' | 'reset'
  let busy = false;

  const WORDS = {
    setup: { title: 'Set up sign-in', lead: 'This computer has no sign-in yet. Choose a user name and password. You will be asked for them each time the app opens.', button: 'Save and open', enter: 'save' },
    signin: { title: 'Sign in', lead: 'Enter your user name and password.', button: 'Sign in', enter: 'sign in' },
    reset: { title: 'New password', lead: 'Enter the license key activated on this computer, the user name, and a new password.', button: 'Save new password', enter: 'save' },
  };

  function show(next, keepNotice) {
    mode = next;
    const w = WORDS[mode];
    $('title').textContent = w.title;
    $('lead').textContent = w.lead;
    $('go').textContent = w.button;
    $('enterWord').textContent = w.enter;
    const askKey = mode === 'reset' || (mode === 'setup' && info.setupNeedsKey);
    $('keyField').hidden = !askKey;
    if (mode === 'setup' && info.setupNeedsKey) $('lead').textContent = 'Sign-in needs to be set up again on this computer. Enter its license key, then choose a user name and password.';
    $('repeatField').hidden = mode === 'signin';
    $('hint').hidden = mode === 'signin';
    $('passLabel').textContent = mode === 'reset' ? 'New password' : 'Password';
    $('password').value = '';
    $('repeat').value = '';
    $('forgot').hidden = mode !== 'signin' || !info.canReset;
    $('back').hidden = mode !== 'reset';
    if (!keepNotice) $('notice').hidden = true;
    $('error').textContent = '';
    const first = askKey ? $('key') : (mode === 'signin' && $('name').value ? $('password') : $('name'));
    first.focus();
  }

  if (info.lastName) $('name').value = info.lastName;
  if (info.notice) { $('notice').textContent = info.notice; $('notice').hidden = false; }
  // Fonts first, so the words don't change shape after the window shows.
  try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]); } catch { /* show anyway */ }
  // Shown only now, with the theme and fonts in place, so nothing flashes or jumps. Visible before show(), so the
  // first box can take the cursor.
  document.body.classList.remove('booting');
  show(mode, true);

  // Groups the license key as XXX-XXXX-XXXX-XXXX-XXXX while typing or pasting.
  $('key').classList.add('code');
  $('key').addEventListener('input', () => {
    const input = $('key');
    const flat = input.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 19);
    const parts = [flat.slice(0, 3)];
    for (let i = 3; i < flat.length; i += 4) parts.push(flat.slice(i, i + 4));
    const shaped = parts.filter(Boolean).join('-');
    if (shaped !== input.value) input.value = shaped;
  });
  for (const id of ['key', 'name', 'password', 'repeat']) $(id).addEventListener('input', () => { $('error').textContent = ''; });

  function fail(text, focusId) {
    $('error').textContent = text;
    const el = $(focusId || 'password');
    el.focus();
    el.select();
  }

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const name = $('name').value.trim();
    const password = $('password').value;
    const repeat = $('repeat').value;
    if (!$('keyField').hidden && !$('key').value.trim()) return fail('Enter the license key of this computer.', 'key');
    if (!name) return fail('Type your user name.', 'name');
    if (!password) return fail(mode === 'signin' ? 'Type your password.' : 'Type a password.', 'password');
    if (mode !== 'signin' && repeat !== password) return fail('The two passwords are not the same.', 'repeat');

    busy = true;
    $('go').disabled = true;
    const label = $('go').textContent;
    $('go').textContent = 'Checking…';
    let r;
    try {
      if (mode === 'setup') r = await api.setUp(name, password, repeat, $('key').value);
      else if (mode === 'signin') r = await api.signIn(name, password);
      else r = await api.reset($('key').value, name, password, repeat);
    } catch {
      r = { ok: false, message: 'Something went wrong. Try again.' };
    }
    busy = false;
    $('go').textContent = label;
    $('go').disabled = false;

    if (r && r.ok) {
      if (mode === 'reset') {
        $('name').value = r.name;
        show('signin');
        $('notice').textContent = `New password saved for ${r.name}. Sign in with it.`;
        $('notice').hidden = false;
        return;
      }
      // The window closes and the app opens; keep the button off so a second Enter does nothing.
      $('go').disabled = true;
      $('go').textContent = 'Opening…';
      return;
    }
    const msg = (r && r.message) || 'That did not work. Try again.';
    if (r && r.waitSeconds) {
      $('go').disabled = true;
      setTimeout(() => { $('go').disabled = false; $('error').textContent = ''; $('password').focus(); }, r.waitSeconds * 1000);
    }
    fail(msg, !$('keyField').hidden && /license key/i.test(msg) ? 'key' : (/user name/i.test(msg) && mode !== 'signin' ? 'name' : 'password'));
  });

  $('forgot').addEventListener('click', () => show('reset'));
  $('back').addEventListener('click', () => show('signin'));
  $('quit').addEventListener('click', () => api.quit());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (mode === 'reset') show('signin');
      else api.quit();
    }
  });
})();
