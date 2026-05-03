/* =========================================================
   PixelPress — app.js
   ========================================================= */

// ── State ─────────────────────────────────────────────────
const S = {
  files:     [],
  format:    'JPEG',
  grayscale: false,
  stripMeta: true,
  results:   [],
};

// ── DOM ───────────────────────────────────────────────────
const $  = id => document.getElementById(id);
const dropZone       = $('dropZone');
const dropOverlay    = $('dropOverlay');
const fileInput      = $('fileInput');
const queue          = $('queue');
const queueList      = $('queueList');
const queueCount     = $('queueCount');
const clearBtn       = $('clearBtn');
const qualitySlider  = $('qualitySlider');
const qualityDisplay = $('qualityDisplay');
const resizeSlider   = $('resizeSlider');
const resizeDisplay  = $('resizeDisplay');
const maxW           = $('maxW');
const maxH           = $('maxH');
const compressBtn    = $('compressBtn');
const resultsSection = $('resultsSection');
const resultsGrid    = $('resultsGrid');
const resultsSummary = $('resultsSummary');
const dlAllBtn       = $('dlAllBtn');
const statsBar       = $('statsBar');
const sCount         = $('sCount');
const sSaved         = $('sSaved');
const sAvg           = $('sAvg');
const themeBtn       = $('themeBtn');
const tGrayscale     = $('tGrayscale');
const tMeta          = $('tMeta');
const fmtRow         = $('fmtRow');
const cardTpl        = $('cardTpl');

// ── Theme ──────────────────────────────────────────────────
const html = document.documentElement;
html.setAttribute('data-theme', localStorage.getItem('px-theme') || 'dark');
themeBtn.addEventListener('click', () => {
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  localStorage.setItem('px-theme', next);
});

// ── Drag & Drop ────────────────────────────────────────────
['dragenter','dragover'].forEach(ev =>
  document.addEventListener(ev, e => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('Files')) dropZone.classList.add('over');
  })
);
['dragleave','drop'].forEach(ev =>
  document.addEventListener(ev, e => { e.preventDefault(); dropZone.classList.remove('over'); })
);
dropZone.addEventListener('drop', e => {
  const imgs = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
  if (imgs.length) addFiles(imgs);
});
dropZone.addEventListener('click', e => { if (e.target.tagName !== 'LABEL') fileInput.click(); });
fileInput.addEventListener('change', () => {
  if (fileInput.files.length) addFiles(Array.from(fileInput.files));
  fileInput.value = '';
});

// ── File Queue ─────────────────────────────────────────────
function addFiles(incoming) {
  const seen = new Set(S.files.map(f => f.name + f.size));
  incoming.filter(f => !seen.has(f.name + f.size)).forEach(f => S.files.push(f));
  renderQueue();
}

function renderQueue() {
  if (!S.files.length) { queue.hidden = true; compressBtn.disabled = true; return; }
  queue.hidden = false;
  compressBtn.disabled = false;
  queueCount.textContent = `${S.files.length} image${S.files.length > 1 ? 's' : ''} selected`;
  queueList.innerHTML = '';

  S.files.forEach((file, i) => {
    const item = document.createElement('div');
    item.className = 'q-item';
    const tid = `qt${i}`;
    item.innerHTML = `
      <img class="q-thumb" id="${tid}" alt=""/>
      <span class="q-name" title="${esc(file.name)}">${esc(file.name)}</span>
      <span class="q-size">${fmtSize(file.size)}</span>
      <button class="q-del" data-i="${i}" title="Remove">&times;</button>`;
    queueList.appendChild(item);

    const r = new FileReader();
    r.onload = e => { const el = document.getElementById(tid); if (el) el.src = e.target.result; };
    r.readAsDataURL(file);
  });

  queueList.querySelectorAll('.q-del').forEach(btn =>
    btn.addEventListener('click', e => { e.stopPropagation(); S.files.splice(+btn.dataset.i, 1); renderQueue(); })
  );
}

clearBtn.addEventListener('click', () => { S.files = []; renderQueue(); });

// ── Controls ───────────────────────────────────────────────
qualitySlider.addEventListener('input', () => qualityDisplay.textContent = qualitySlider.value);
resizeSlider .addEventListener('input', () => resizeDisplay .textContent = resizeSlider.value + '%');

fmtRow.querySelectorAll('.fmt-btn').forEach(btn => btn.addEventListener('click', () => {
  fmtRow.querySelectorAll('.fmt-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  S.format = btn.dataset.fmt;
}));

tGrayscale.addEventListener('click', () => {
  S.grayscale = !S.grayscale;
  tGrayscale.querySelector('.toggle').classList.toggle('active', S.grayscale);
});
tMeta.addEventListener('click', () => {
  S.stripMeta = !S.stripMeta;
  tMeta.querySelector('.toggle').classList.toggle('active', S.stripMeta);
});

// ── Compress ───────────────────────────────────────────────
compressBtn.addEventListener('click', async () => {
  if (!S.files.length) return;

  const label   = compressBtn.querySelector('.btn-compress-label');
  const loading = compressBtn.querySelector('.btn-compress-loading');
  label.hidden = false; loading.hidden = true; // reset first
  label.hidden = true;  loading.hidden = false;
  compressBtn.disabled = true;

  const fd = new FormData();
  S.files.forEach(f => fd.append('files', f));
  fd.append('quality',    qualitySlider.value);
  fd.append('format',     S.format);
  fd.append('resize_pct', resizeSlider.value);
  if (maxW.value) fd.append('max_w', maxW.value);
  if (maxH.value) fd.append('max_h', maxH.value);
  fd.append('grayscale',  S.grayscale  ? 'true' : 'false');
  fd.append('strip_meta', S.stripMeta  ? 'true' : 'false');

  try {
    const res  = await fetch('/compress', { method: 'POST', body: fd });
    const data = await res.json();
    S.results  = data.results || [];
    renderResults(data.results, data.errors);
  } catch (err) {
    alert('Compression failed: ' + err.message);
  } finally {
    label.hidden = false; loading.hidden = true;
    compressBtn.disabled = false;
  }
});

// ── Results ────────────────────────────────────────────────
function renderResults(results, errors) {
  resultsGrid.innerHTML = '';
  if (!results.length && !errors.length) return;
  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Errors
  errors.forEach(e => {
    const d = document.createElement('div');
    d.className = 'err-card';
    d.textContent = `❌  ${e.filename}: ${e.error}`;
    resultsGrid.appendChild(d);
  });

  // Cards
  results.forEach((r, idx) => {
    const card = cardTpl.content.cloneNode(true).querySelector('.result-card');
    card.style.animationDelay = `${idx * 0.055}s`;

    card.querySelector('.card-filename').textContent = r.filename;
    const pct = r.reduction;
    card.querySelector('.card-badge').textContent    = `${pct >= 0 ? '-' : '+'}${Math.abs(pct)}%`;

    card.querySelector('.img-orig').src = r.orig_preview;
    card.querySelector('.img-comp').src = r.comp_preview;

    card.querySelector('.orig-dims').textContent = `${r.orig_info.width}×${r.orig_info.height}`;
    card.querySelector('.orig-size').textContent = r.orig_size_fmt;
    card.querySelector('.comp-dims').textContent = `${r.comp_info.width}×${r.comp_info.height}`;
    card.querySelector('.comp-size').textContent = r.comp_size_fmt;

    const fill = card.querySelector('.reduction-fill');
    card.querySelector('.reduction-txt').textContent =
      `${pct >= 0 ? '-' : '+'}${Math.abs(pct)}% ${pct >= 0 ? 'smaller' : 'larger'}`;

    requestAnimationFrame(() =>
      setTimeout(() => fill.style.width = Math.max(0, Math.min(100, pct)) + '%', 80 + idx * 55)
    );

    card.querySelector('.btn-dl').addEventListener('click', () => {
      window.location.href = `/download/${encodeURIComponent(r.download_id)}`;
    });

    resultsGrid.appendChild(card);
  });

  // Summary
  const totOrig = results.reduce((s, r) => s + r.orig_size, 0);
  const totComp = results.reduce((s, r) => s + r.comp_size, 0);
  resultsSummary.textContent =
    `${results.length} image${results.length > 1 ? 's' : ''} · ${fmtSize(totOrig)} → ${fmtSize(totComp)}`;

  dlAllBtn.hidden = results.length < 2;
  updateStats(results);
}

function updateStats(results) {
  if (!results.length) return;
  statsBar.hidden = false;
  const saved   = results.reduce((s, r) => s + (r.orig_size - r.comp_size), 0);
  const avgRed  = results.reduce((s, r) => s + r.reduction, 0) / results.length;
  sCount.textContent = results.length;
  sSaved.textContent = fmtSize(Math.abs(saved));
  sAvg.textContent   = `${avgRed >= 0 ? '-' : '+'}${Math.abs(avgRed).toFixed(1)}%`;
}

// ── Download All ───────────────────────────────────────────
dlAllBtn.addEventListener('click', async () => {
  const names = S.results.map(r => r.download_id);
  if (!names.length) return;
  dlAllBtn.disabled = true;
  dlAllBtn.textContent = 'Zipping…';
  try {
    const res  = await fetch('/download-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filenames: names }),
    });
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href: url, download: 'pixelpress_compressed.zip' }).click();
    URL.revokeObjectURL(url);
  } catch (e) {
    alert('Download failed: ' + e.message);
  } finally {
    dlAllBtn.disabled = false;
    dlAllBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 2V9M7 9L4.5 6.5M7 9L9.5 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M2 12H12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> Download All (.zip)`;
  }
});

// ── Utils ──────────────────────────────────────────────────
function fmtSize(b) {
  if (b < 1024)       return b + ' B';
  if (b < 1_048_576)  return (b / 1024).toFixed(1) + ' KB';
  return (b / 1_048_576).toFixed(2) + ' MB';
}
function esc(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
