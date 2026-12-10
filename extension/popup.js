const ext = globalThis.browser || globalThis.chrome;
const DEFAULTS = {
  sites: [], threshold: 232, bubbles: true, grayPages: true, pageBg: true,
  panelBox: 'auto', // protection boxes around panels: 'auto' | 'all' | 'off'
  darkColor: '#121212', bubbleColor: '#26262c', textColor: '#e8e8e8',
  lang: '' // '' = follow the browser's language
};
// One folder per entry in extension/_locales/. Names are shown in their own language.
const LANGS = {
  en: 'English', th: 'ไทย', ko: '한국어', ja: '日本語', zh_CN: '简体中文', zh_TW: '繁體中文',
  es: 'Español', pt_BR: 'Português (Brasil)', id: 'Bahasa Indonesia', fr: 'Français'
};
// Quick picks in the color picker. The first of each row is the default, which Reset goes back to.
const PRESETS = {
  darkColor: ['#121212', '#000000', '#0d1117', '#1b1826', '#201a16', '#10201c'],
  bubbleColor: ['#26262c', '#1c1c1e', '#2f2b45', '#35312a', '#1f2f3a', '#3c3c40'],
  textColor: ['#e8e8e8', '#ffffff', '#d8d2c0', '#c9d4e8', '#ffd9a0', '#b4b4b8']
};
const $ = id => document.getElementById(id);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const save = patch => ext.storage.sync.set(patch);
const settings = { ...DEFAULTS };

// ---------- Language ----------

// The browser picks the locale for ext.i18n by itself. A language chosen in the popup
// is read from its messages.json instead, because that choice cannot be passed to ext.i18n.
async function translator(lang) {
  const auto = key => ext.i18n.getMessage(key);
  if (!LANGS[lang]) return auto;
  try {
    const messages = await (await fetch(ext.runtime.getURL(`_locales/${lang}/messages.json`))).json();
    return key => (messages[key] && messages[key].message) || auto(key);
  } catch {
    return auto;
  }
}

// The language the popup ends up in: the chosen one, else the browser's, else English
function shownLanguage(lang) {
  if (LANGS[lang]) return lang;
  const ui = ext.i18n.getUILanguage().replace('-', '_');
  return LANGS[ui] ? ui : LANGS[ui.split('_')[0]] ? ui.split('_')[0] : 'en';
}

async function applyLanguage(lang) {
  const t = await translator(lang);
  const shown = shownLanguage(lang);
  document.documentElement.lang = shown.replace('_', '-');
  // A missing key keeps the English text of popup.html
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const text = t(el.dataset.i18n);
    if (text) el.textContent = text;
  }
  for (const el of document.querySelectorAll('[data-i18n-label]')) {
    const text = t(el.dataset.i18nLabel);
    if (text) { el.setAttribute('aria-label', text); el.title = text; }
  }
  $('langName').textContent = LANGS[shown];
  for (const option of $('langs').children) option.setAttribute('aria-checked', String(option.dataset.lang === (LANGS[lang] ? lang : '')));
}

// ---------- Colors ----------

function parseHex(text) {
  let hex = String(text).trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) hex = hex.replace(/./g, '$&$&');
  return /^[0-9a-f]{6}$/.test(hex) ? '#' + hex : null;
}

function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }) {
  const channel = n => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

// Puts the three colors on the sample page and the chips
function paintColors() {
  document.body.style.setProperty('--dark', settings.darkColor);
  document.body.style.setProperty('--bubble', settings.bubbleColor);
  document.body.style.setProperty('--text', settings.textColor);
  for (const chip of document.querySelectorAll('.chip')) chip.querySelector('code').textContent = settings[chip.dataset.color];
  $('scene').classList.toggle('plain', !settings.bubbles);
}

// ---------- Protection box (three-way choice) ----------

function paintBoxMode() {
  for (const option of $('panelBox').children) {
    const on = option.dataset.mode === settings.panelBox;
    option.setAttribute('aria-checked', String(on));
    option.tabIndex = on ? 0 : -1;
  }
  for (const hint of document.querySelectorAll('[data-box-hint]')) hint.hidden = hint.dataset.boxHint !== settings.panelBox;
}

function setBoxMode(mode) {
  if (mode === settings.panelBox) return;
  settings.panelBox = mode;
  save({ panelBox: mode });
  paintBoxMode();
}

// ---------- Sheet (color picker and language list) ----------

let opener = null;

function openSheet(view, title, from) {
  opener = from;
  $('picker').hidden = view !== 'picker';
  $('langs').hidden = view !== 'langs';
  $('sheetTitle').textContent = title;
  $('sheet').inert = false;
  $('app').inert = true;
  document.body.classList.add('sheet-open');
  $('sheet').focus({ preventScroll: true });
}

function closeSheet() {
  if (!document.body.classList.contains('sheet-open')) return;
  document.body.classList.remove('sheet-open');
  $('sheet').inert = true;
  $('app').inert = false;
  pick = null;
  if (opener) opener.focus({ preventScroll: true });
}

// Drag the top of the sheet down to close it; a short drag springs back
function dragSheet() {
  const sheet = $('sheet'), top = $('sheetTop'), scrim = $('scrim');
  let drag = null;
  top.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('button')) return;
    drag = { y: e.clientY, dy: 0, at: e.timeStamp, speed: 0 };
    top.setPointerCapture(e.pointerId);
    sheet.classList.add('dragging');
  });
  top.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    drag.speed = (dy - drag.dy) / Math.max(1, e.timeStamp - drag.at);
    drag.dy = dy;
    drag.at = e.timeStamp;
    sheet.style.transform = `translateY(${dy > 0 ? dy : dy * .15}px)`; // upward it only gives a little
    scrim.style.opacity = 1 - clamp(dy / 320, 0, .8);
  });
  const end = () => {
    if (!drag) return;
    const { dy, speed } = drag;
    drag = null;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    scrim.style.opacity = '';
    if (dy > 70 || (dy > 12 && speed > .6)) closeSheet();
  };
  top.addEventListener('pointerup', end);
  top.addEventListener('pointercancel', end);
}

// ---------- Color picker ----------

let pick = null; // { key, hex, hsv } while the picker is open

function showPick(keepHexField) {
  const style = $('picker').style;
  style.setProperty('--h', pick.hsv.h);
  style.setProperty('--s', pick.hsv.s);
  style.setProperty('--v', pick.hsv.v);
  style.setProperty('--c', pick.hex);
  $('hue').value = pick.hsv.h;
  if (!keepHexField) {
    $('hex').value = pick.hex;
    $('hex').classList.remove('bad');
  }
  for (const preset of $('presets').children) preset.setAttribute('aria-pressed', String(preset.dataset.hex === pick.hex));
  settings[pick.key] = pick.hex;
  paintColors();
}

function pickHex(hex, keepHexField) {
  const hsv = hexToHsv(hex);
  if (!hsv.s || !hsv.v) hsv.h = pick.hsv ? pick.hsv.h : 0; // greys have no hue: keep the slider where it was
  pick.hex = hex;
  pick.hsv = hsv;
  showPick(keepHexField);
}

function pickHsv(patch) {
  Object.assign(pick.hsv, patch);
  pick.hex = hsvToHex(pick.hsv);
  showPick();
}

const commitPick = () => save({ [pick.key]: pick.hex });

function openPicker(chip) {
  const key = chip.dataset.color;
  pick = { key, hex: settings[key], hsv: null };
  $('presets').replaceChildren(...PRESETS[key].map(hex => {
    const preset = document.createElement('button');
    preset.type = 'button';
    preset.className = 'preset';
    preset.dataset.hex = hex;
    preset.title = hex.toUpperCase();
    preset.setAttribute('aria-label', hex.toUpperCase());
    preset.style.setProperty('--c', hex);
    return preset;
  }));
  pickHex(settings[key]);
  openSheet('picker', chip.querySelector('span').textContent, chip);
}

function setUpPicker() {
  const sv = $('sv');
  const fromPointer = e => {
    const r = sv.getBoundingClientRect();
    pickHsv({ s: clamp((e.clientX - r.left) / r.width, 0, 1), v: 1 - clamp((e.clientY - r.top) / r.height, 0, 1) });
  };
  sv.addEventListener('pointerdown', e => {
    if (e.button) return;
    sv.setPointerCapture(e.pointerId);
    sv.classList.add('drag');
    fromPointer(e);
  });
  sv.addEventListener('pointermove', e => { if (sv.classList.contains('drag')) fromPointer(e); });
  const end = () => {
    if (!sv.classList.contains('drag')) return;
    sv.classList.remove('drag');
    commitPick();
  };
  sv.addEventListener('pointerup', end);
  sv.addEventListener('pointercancel', end);
  // Arrow keys move the point; Shift takes bigger steps
  const steps = { ArrowLeft: ['s', -1], ArrowRight: ['s', 1], ArrowDown: ['v', -1], ArrowUp: ['v', 1] };
  sv.addEventListener('keydown', e => {
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    pickHsv({ [step[0]]: clamp(pick.hsv[step[0]] + step[1] * (e.shiftKey ? .1 : .02), 0, 1) });
  });
  sv.addEventListener('keyup', e => { if (steps[e.key]) commitPick(); });

  $('hue').addEventListener('input', e => pickHsv({ h: +e.target.value }));
  $('hue').addEventListener('change', commitPick);
  $('hex').addEventListener('input', e => {
    const hex = parseHex(e.target.value);
    e.target.classList.toggle('bad', !hex);
    if (hex) { pickHex(hex, true); commitPick(); }
  });
  $('hex').addEventListener('blur', () => { if (pick) showPick(); }); // tidy up what was typed
  $('hex').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $('reset').addEventListener('click', () => { pickHex(DEFAULTS[pick.key]); commitPick(); });
  $('presets').addEventListener('click', e => {
    const preset = e.target.closest('.preset');
    if (preset) { pickHex(preset.dataset.hex); commitPick(); }
  });
}

// ---------- Controls ----------

// A switch can be tapped (the checkbox does that itself) or dragged across.
function dragSwitch(sw) {
  const input = sw.querySelector('input'), thumb = sw.querySelector('.thumb');
  let start = null;
  sw.addEventListener('pointerdown', e => {
    if (!input.disabled && !e.button) start = { x: e.clientX, from: input.checked, moved: false };
  });
  sw.addEventListener('pointermove', e => {
    if (!start) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) { start = null; return; } // let go outside the switch
    const dx = e.clientX - start.x;
    if (!start.moved) {
      if (Math.abs(dx) < 4) return;
      start.moved = true;
      sw.setPointerCapture(e.pointerId);
      sw.classList.add('drag');
    }
    const pos = clamp(+start.from + dx / (sw.offsetWidth - thumb.offsetWidth - 6), 0, 1);
    thumb.style.setProperty('--t', pos);
    input.checked = pos > .5;
  });
  const end = e => {
    if (!start) return;
    const { from, moved } = start;
    start = null;
    if (!moved) return;
    sw.classList.remove('drag');
    thumb.style.removeProperty('--t');
    if (e.type === 'pointercancel') input.checked = from;
    else if (input.checked !== from) input.dispatchEvent(new Event('change', { bubbles: true }));
    // The click that ends a drag must not flip the switch back
    const swallow = click => { click.preventDefault(); click.stopPropagation(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }));
  };
  sw.addEventListener('pointerup', end);
  sw.addEventListener('pointercancel', end);
}

// Colors the part of a slider's track that is left of the thumb
const fillSlider = slider => slider.style.setProperty('--f', (slider.value - slider.min) / (slider.max - slider.min));

// Tells each piece of glass under the pointer where it is, for the light on its rim
function trackPointer(e) {
  if (!(e.target instanceof Element)) return;
  for (let el = e.target.closest('.lit'); el; el = el.parentElement && el.parentElement.closest('.lit')) {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }
}

(async () => {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try {
    const url = new URL(tab.url);
    if (/^https?:$/.test(url.protocol)) host = url.hostname; // not chrome://extensions, about:, the new tab...
  } catch { /* no address to read */ }

  Object.assign(settings, await ext.storage.sync.get(DEFAULTS));
  for (const key of Object.keys(PRESETS)) settings[key] = parseHex(settings[key]) || DEFAULTS[key];

  $('host').textContent = $('host').title = host;
  $('host').hidden = !host;
  $('unavailable').hidden = !!host;
  $('hero').classList.toggle('disabled', !host);
  $('site').checked = !!host && settings.sites.includes(host);
  $('site').disabled = !host;
  document.body.classList.toggle('off', !$('site').checked);
  $('threshold').value = settings.threshold;
  $('thv').textContent = settings.threshold;
  fillSlider($('threshold'));
  for (const key of ['bubbles', 'grayPages', 'pageBg']) $(key).checked = settings[key];
  if (!['off', 'auto', 'all'].includes(settings.panelBox)) settings.panelBox = DEFAULTS.panelBox;
  paintBoxMode();
  paintColors();

  for (const [code, name] of Object.entries(LANGS)) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'lang-opt lit';
    option.setAttribute('role', 'radio');
    option.dataset.lang = code;
    option.lang = code.replace('_', '-');
    option.append(Object.assign(document.createElement('span'), { textContent: name }));
    $('langs').append(option);
  }
  try { await applyLanguage(settings.lang); } finally { document.body.classList.add('ready'); }

  addEventListener('pointermove', trackPointer, { passive: true });
  addEventListener('pointerdown', trackPointer, { passive: true });
  document.querySelectorAll('.sw').forEach(dragSwitch);
  dragSheet();
  setUpPicker();

  $('site').addEventListener('change', async e => {
    document.body.classList.toggle('off', !e.target.checked);
    const { sites } = await ext.storage.sync.get(DEFAULTS);
    const i = sites.indexOf(host);
    if (e.target.checked && i < 0) sites.push(host);
    if (!e.target.checked && i >= 0) sites.splice(i, 1);
    save({ sites });
  });
  $('threshold').addEventListener('input', e => { $('thv').textContent = e.target.value; fillSlider(e.target); });
  $('threshold').addEventListener('change', e => save({ threshold: +e.target.value }));
  for (const key of ['bubbles', 'grayPages', 'pageBg']) {
    $(key).addEventListener('change', e => {
      settings[key] = e.target.checked;
      save({ [key]: e.target.checked });
      paintColors();
    });
  }
  $('panelBox').addEventListener('click', e => {
    const option = e.target.closest('[data-mode]');
    if (option) setBoxMode(option.dataset.mode);
  });
  // a radio group: the arrow keys move the choice
  $('panelBox').addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const options = [...$('panelBox').children], i = options.findIndex(o => o.dataset.mode === settings.panelBox);
    const next = options[(i + step + options.length) % options.length];
    setBoxMode(next.dataset.mode);
    next.focus();
  });
  for (const chip of document.querySelectorAll('.chip')) chip.addEventListener('click', () => openPicker(chip));

  $('langBtn').addEventListener('click', () => openSheet('langs', $('langBtn').getAttribute('aria-label'), $('langBtn')));
  $('langs').addEventListener('click', e => {
    const option = e.target.closest('.lang-opt');
    if (!option) return;
    settings.lang = option.dataset.lang;
    save({ lang: settings.lang });
    applyLanguage(settings.lang);
    closeSheet();
  });
  $('sheetClose').addEventListener('click', closeSheet);
  $('scrim').addEventListener('click', closeSheet);
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('sheet-open')) { e.preventDefault(); closeSheet(); }
  });
})();
