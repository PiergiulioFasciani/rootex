// The first-run LaTeX setup window (talks to the app through preload-setup.cjs).
const $ = (id) => document.getElementById(id);
const api = window.rootexSetup;
const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;

// "Prefer a full installation? Install MacTeX / TeX Live or MiKTeX, then click Look again."
const link = (text, url) => { const b = document.createElement('button'); b.className = 'linkish'; b.textContent = text; b.addEventListener('click', () => api.openExternal(url)); return b; };
const full = $('full');
const options = {
  darwin: [['MacTeX', 'https://www.tug.org/mactex/']],
  win32: [['TeX Live', 'https://www.tug.org/texlive/windows.html'], ['MiKTeX', 'https://miktex.org/download']],
  linux: [['TeX Live', 'https://www.tug.org/texlive/']],
}[api.platform] || [['TeX Live', 'https://www.tug.org/texlive/']];
full.append('Prefer a full installation? Install ');
options.forEach(([t, u], i) => { if (i) full.append(' or '); full.append(link(t, u)); });
full.append(api.platform === 'linux' ? ' (or your distribution’s texlive packages), then click' : ', then click');

api.info().then((info) => {
  if (info.problems?.length) $('why').textContent = `RooTeX didn’t find a LaTeX it can use. ${info.problems.join(' ')}`;
});

function busy(on) {
  $('choose').hidden = on;
  $('progress').hidden = !on;
  $('skip').hidden = on;
}

function showError(message) {
  $('error').textContent = message || '';
  $('error').hidden = !message;
}

api.onProgress((p) => {
  if (p.phase === 'download') {
    $('phase').textContent = 'Downloading LaTeX…';
    if (p.total) { $('bar').value = p.received / p.total; $('detail').textContent = `${mb(p.received)} of ${mb(p.total)}`; } else { $('bar').removeAttribute('value'); $('detail').textContent = mb(p.received); }
  } else if (p.phase === 'unpack') {
    $('phase').textContent = 'Unpacking…'; $('bar').removeAttribute('value'); $('detail').textContent = '';
    $('cancel').disabled = true;
  } else if (p.phase === 'finish') {
    $('phase').textContent = 'Adding a few extras (needs the internet)…'; $('detail').textContent = 'SyncTeX, latexmk, makeindex';
  }
});

$('download').addEventListener('click', async () => {
  showError('');
  busy(true);
  $('cancel').disabled = false;
  const r = await api.install();
  if (!r.ok) { busy(false); showError(r.cancelled ? '' : r.message); }
});
$('cancel').addEventListener('click', () => api.cancel());
$('pick').addEventListener('click', async () => {
  showError('');
  const r = await api.pick();
  if (r && !r.ok) showError(r.message);
});
$('again').addEventListener('click', async () => {
  showError('');
  const r = await api.again();
  if (!r.ok) showError('Still no LaTeX found. If you just installed it, try restarting your computer, or choose its folder.');
});
$('skip').addEventListener('click', () => api.skip());
