// The light page. Its keyboard picture is a mirror: the server (keyboard.mjs) streams the very frames
// it sends to the real keys, so the picture and the keyboard always match. Settings change setup.json.
import { KEYS, OFF } from './layout.js';
import { THEMES, SINGLES, BACKGROUNDS, PRESSES, SPECIALS, FN_MAPS, DEFAULT, BG_DEFAULTS, normalize, background, frame } from './effects.js';
import { byCode, byLabel, ARROWS, DIGITS, SHORTCUTS } from './live.js';

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const stripe = (colors) => (colors === 'rainbow' ? 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f)' : `linear-gradient(90deg,${[...colors, colors[0]].slice(0, Math.max(2, colors.length)).join(',')})`);

let setup = structuredClone(DEFAULT);
let mine = [], typingFromKeyboard = false;

// Tell the server about something done here. It plays on the real keyboard and comes back in the mirror.
const send = (op) => fetch('/api/input', { method: 'POST', body: JSON.stringify(op) }).catch(() => {});

// ---------- keyboard picture ----------
const els = KEYS.map((k) => {
  const b = make('button', { className: 'key' }, make('span', { className: 'cap', textContent: k.label }));
  b.dataset.i = k.i;
  b.setAttribute('aria-label', k.label || 'Space');
  Object.assign(b.style, {
    left: `calc(var(--pad) + var(--u) * ${k.x})`, top: `calc(var(--pad) + var(--u) * ${k.y})`,
    width: `calc(var(--u) * ${k.w})`, height: 'var(--u)',
  });
  $('board').append(b);
  return b;
});
// The light itself is painted on two small canvases that the page blurs: one under the caps (the LEDs showing in
// the gaps between the keys) and one around the board (the light they throw on the desk). A color is drawn as
// light, not as paint: its hue at full strength, see-through by how dim it is, so a dark key adds nothing.
const lightCv = $('light'), spillCv = $('spill'), PX = 16;
lightCv.width = spillCv.width = 15 * PX;
lightCv.height = spillCv.height = 5 * PX;
const lightG = lightCv.getContext('2d'), spillG = spillCv.getContext('2d');
// The far light: a small copy of the same picture with a wide empty border, which the page stretches across the
// whole desk and blurs heavily (it reaches under the glass sheet, which picks it up). Repainted a few times a
// second; it is slow light.
const ambCv = $('ambient'), ambG = ambCv.getContext('2d'), AP = 4, AX = 10, AY = 8;
ambCv.width = (15 + 2 * AX) * AP;
ambCv.height = (5 + 2 * AY) * AP;
let ambAt = 0;
function paintAmbient() {
  if (!ambCv.offsetParent) return; // not shown in the menu bar pop-up
  ambG.clearRect(0, 0, ambCv.width, ambCv.height);
  ambG.drawImage(lightCv, AX * AP, AY * AP, 15 * AP, 5 * AP);
}
let lastFrame = '';
function paintKeys(hex, down) {
  if (hex !== lastFrame) {
    lastFrame = hex;
    lightG.clearRect(0, 0, lightCv.width, lightCv.height);
    for (let i = 0; i < els.length; i++) {
      const v = parseInt(hex.slice(i * 6, i * 6 + 6), 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255, top = Math.max(r, g, b), st = els[i].style;
      st.setProperty('--c', '#' + hex.slice(i * 6, i * 6 + 6));
      st.setProperty('--l', `rgb(${Math.max(r, 132)},${Math.max(g, 134)},${Math.max(b, 142)})`); // the lettering: lit by the key, never darker than grey
      if (top < 6) continue;
      const k = KEYS[i], f = 255 / top;
      lightG.fillStyle = `rgba(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)},${((top / 255) ** 0.65).toFixed(3)})`;
      lightG.fillRect(k.x * PX, k.y * PX, k.w * PX, PX);
    }
    spillG.clearRect(0, 0, spillCv.width, spillCv.height);
    spillG.drawImage(lightCv, 0, 0);
    const now = performance.now();
    if (now - ambAt > 110) { ambAt = now; paintAmbient(); }
  }
  els.forEach((el, i) => el.classList.toggle('pressed', down.has(i)));
}
// Every frame the keyboard gets arrives here too: 61 colors as one hex string, plus the keys held down.
// Only while the page can be seen: a closed menu bar pop-up or a hidden tab draws nothing and asks for nothing.
let mirror = null, shown = true;
const awake = () => shown && !document.hidden;
function wake() {
  if (awake() && !mirror) {
    mirror = new EventSource('/api/mirror');
    mirror.onmessage = (e) => { const m = JSON.parse(e.data); paintKeys(m.c, new Set(m.p)); };
    keyboardStatus();
  } else if (!awake() && mirror) { mirror.close(); mirror = null; }
}
document.addEventListener('visibilitychange', wake);
window.kbShown = (v) => { shown = !!v; wake(); }; // the Mac app says when its pop-up opens and closes

// Clicking a key in the picture does what pressing it would do.
const HOLD_KEYS = {
  [byLabel('FN1')]: 'fn1', [byLabel('FN2')]: 'fn2', [byCode('MetaLeft')]: 'cmd',
  [byCode('ShiftLeft')]: 'shift', [byCode('ShiftRight')]: 'shift',
  [byCode('AltLeft')]: 'alt', [byCode('AltRight')]: 'alt', [byCode('ControlLeft')]: 'ctrl', [byCode('ControlRight')]: 'ctrl',
};
let capsDemo = false;
$('board').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.key');
  if (!el) return;
  e.preventDefault();
  const i = +el.dataset.i, k = KEYS[i];
  if (HOLD_KEYS[i]) return holdWhilePointer(HOLD_KEYS[i]);
  if (k.code === 'CapsLock') send({ t: 'caps', on: (capsDemo = !capsDemo) });
  send({ t: 'key', code: k.code });
});
function holdWhilePointer(id, btn) {
  send({ t: 'hold', id, on: true });
  btn?.classList.add('held');
  const up = () => { send({ t: 'hold', id, on: false }); btn?.classList.remove('held'); removeEventListener('pointerup', up); };
  addEventListener('pointerup', up);
}
document.querySelectorAll('[data-hold]').forEach((b) => b.addEventListener('pointerdown', () => holdWhilePointer(b.dataset.hold, b)));

// Typing: the real keyboard reports its own keys, so the browser's are only used when the keyboard is disconnected.
const HOLD_CODES = { MetaLeft: 'cmd', MetaRight: 'cmd', ShiftLeft: 'shift', ShiftRight: 'shift', AltLeft: 'alt', AltRight: 'alt', ControlLeft: 'ctrl', ControlRight: 'ctrl' };
addEventListener('keydown', (e) => {
  if (e.target.closest('input')) return;
  if (['Space', 'Backspace', 'Tab'].includes(e.code) || (e.metaKey && SHORTCUTS[e.code])) e.preventDefault();
  if (typingFromKeyboard || e.repeat) return;
  if (HOLD_CODES[e.code]) return send({ t: 'hold', id: HOLD_CODES[e.code], on: true });
  send({ t: 'caps', on: e.getModifierState('CapsLock') });
  send({ t: 'key', code: e.code, meta: e.metaKey });
});
addEventListener('keyup', (e) => { if (!typingFromKeyboard && HOLD_CODES[e.code]) send({ t: 'hold', id: HOLD_CODES[e.code], on: false }); });

// What each Try button does.
let tryCount = 0;
function tryIt(id) {
  tryCount++;
  if (id === 'caps') { send({ t: 'caps', on: true }); setTimeout(() => send({ t: 'caps', on: false }), 2500); return; } // a 2.5 second look
  if (id === 'idle') return send({ t: 'idle' });
  if (id === 'fun') return send({ t: 'fun' });
  if (id === 'claude') { send({ t: 'claude', working: true }); setTimeout(() => send({ t: 'claude', working: false, pulse: true }), 3500); return; }
  if (id === 'speed') { // 3 seconds of spamming the keys, far faster than typing
    const letters = KEYS.filter((k) => /^[A-Z]$/.test(k.label));
    for (let n = 0; n < 70; n++) setTimeout(() => send({ t: 'key', code: letters[Math.floor(Math.random() * letters.length)].code }), n * 45);
    return;
  }
  if (id === 'numbers') return send({ t: 'key', code: DIGITS[tryCount % 10] });
  if (id === 'arrows') return send({ t: 'key', code: Object.keys(ARROWS)[tryCount % 4] });
  if (id === 'bt') return send({ t: 'event', id: 'bt', i: byCode(DIGITS[tryCount % 4]) });
  if (id === 'battery') return send({ t: 'event', id: 'battery' });
  const code = { backspace: 'Backspace', enter: 'Enter', space: 'Space', esc: 'Escape', tab: 'Tab' }[id];
  if (code) return send({ t: 'key', code });
  const sc = Object.entries(SHORTCUTS).find(([, v]) => v === id);
  if (sc) return send({ t: 'key', code: sc[0], meta: true });
}

// ---------- status: is the keyboard there, its battery, and changes made from the keyboard ----------
let rev, build;
async function keyboardStatus() {
  let st = {};
  try { st = await (await fetch('/api/keyboard')).json(); } catch { /* server stopped */ }
  if (build !== undefined && st.build !== undefined && st.build !== build) return location.reload(); // the page was updated
  build = st.build ?? build;
  typingFromKeyboard = !!(st.connected || st.bluetooth);
  const reach = st.bluetooth ? 'bt' : st.connected ? 'cable' : 'none'; // how the lights get to the keyboard right now
  $('claude').hidden = !st.claude || !setup.specials.claude.on; // a Claude session is working right now
  $('claude').textContent = st.bothAssistants ? 'Claude and Codex are working' : st.assistant === 'codex' ? 'Codex is working' : 'Claude is working';
  $('claude').style.setProperty('--c', st.assistantColor || setup.specials.claude.color);
  $('conn').textContent = { cable: 'On cable', bt: 'On Bluetooth', none: 'Not connected' }[reach];
  $('conn').dataset.state = reach;
  $('conn').title = { cable: 'The picture shows exactly what your keyboard shows.', bt: 'The keyboard runs its own lights and the picture keeps up over Bluetooth.', none: 'Plug in the keyboard or connect it over Bluetooth.' }[reach];
  $('hint').textContent = reach === 'none' ? 'Preview: type or click the keys.' : '';
  if (st.lightsOn !== undefined) $('lights').setAttribute('aria-checked', !!st.lightsOn);
  $('batt').hidden = st.battery == null;
  if (st.battery != null) { // the same colors the keyboard's own battery row uses
    $('batt').lastChild.textContent = st.battery + '%';
    $('batt').style.setProperty('--level', st.battery / 100);
    $('batt').style.setProperty('--fill-color', st.battery < 20 ? '#FF0000' : st.battery < 50 ? '#FFD000' : '#3CFF6E');
  }
  if (rev !== undefined && st.rev !== undefined && st.rev !== rev) await load(); // changed from the keyboard (FN2 + 9, -, =)
  rev = st.rev ?? rev;
}
setInterval(() => { if (awake()) keyboardStatus(); }, 1000);

// Lights on or off (the same as FN2 + 0 on the keyboard).
$('lights').onclick = () => {
  const on = $('lights').getAttribute('aria-checked') !== 'true';
  $('lights').setAttribute('aria-checked', on);
  fetch('/api/lights?on=' + (on ? 1 : 0), { method: 'POST' }).catch(() => {});
};
// In the menu bar pop-up of the Mac app: a button that opens the app's full window.
$('openwin').hidden = document.documentElement.dataset.in !== 'menubar';
$('openwin').onclick = () => window.webkit?.messageHandlers?.app?.postMessage('window');

// ---------- colors: a dense palette with the name of the one in use ----------
function palette(el, current, choose, withSets) {
  const title = (c) => (c === OFF ? 'Black: keys off' : c);
  const name = (c) => THEMES.find((t) => same(t.colors, c))?.name || title(Array.isArray(c) ? c[0] : c);
  const label = make('b', { textContent: name(current) });
  const kids = [];
  const chip = (cls, value, text, bg) => {
    const b = make('button', { className: cls, title: text });
    b.style.background = bg;
    b.setAttribute('aria-label', text);
    b.setAttribute('aria-pressed', same(current, value));
    b.onclick = () => choose(value);
    b.onpointerenter = () => { label.textContent = text; };
    b.onpointerleave = () => { label.textContent = name(current); };
    return b;
  };
  // Three kinds, each in rows of its own that fill the width: color sets, single colors, your own colors.
  if (withSets) kids.push(make('div', { className: 'swatches sets' }, ...THEMES.map((t) => chip('set', t.colors, t.name, stripe(t.colors)))));
  const one = (c) => chip(c === OFF ? 'dot none' : 'dot', withSets ? [c] : c, title(c), c);
  const extra = mine.filter((c) => !SINGLES.includes(c)); // your own colors, minus any already in the row
  const input = make('input', { type: 'color', value: '#00c8ff', title: 'Pick any color (it is kept in your colors)' });
  input.setAttribute('aria-label', 'Pick any color');
  input.onchange = async () => {
    const c = input.value.toUpperCase();
    mine = [c, ...mine.filter((x) => x !== c)].slice(0, 24);
    await fetch('/api/colors', { method: 'PUT', body: JSON.stringify(mine) });
    choose(withSets ? [c] : c);
  };
  const add = make('label', { className: 'add', title: 'Add your own color' }, '+', input);
  kids.push(make('div', { className: 'swatches' }, ...SINGLES.map(one), ...(extra.length ? [] : [add])));
  if (extra.length) kids.push(make('div', { className: 'swatches' }, ...extra.map(one), add));
  el.replaceChildren(make('p', { className: 'picked' }, make('span', { textContent: 'Colors' }), label), make('div', { className: 'palette' }, ...kids));
}

// ---------- options you can see: small live keyboards ----------
const tiles = []; // { cv, b, id, list, preview(now) }
function paintMini(cv, colors) {
  const g = cv.getContext('2d'), s = cv.width / 15.6, o = s * 0.3;
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#0c0c0e';
  g.fillRect(0, 0, cv.width, cv.height);
  KEYS.forEach((k, i) => {
    g.fillStyle = colors[i] === OFF ? '#1c1d20' : colors[i];
    g.beginPath(); g.roundRect(o + k.x * s + 1.5, o + k.y * s + 1.5, k.w * s - 3, s - 3, 4.5); g.fill();
  });
}
function tileGrid(el, list, choose, preview) {
  el.replaceChildren(...list.map((o) => {
    const cv = make('canvas', { width: 312, height: 112 });
    const b = make('button', { className: 'tile' }, cv, make('span', { textContent: o.name }));
    b.onclick = () => choose(o.id);
    tiles.push({ cv, b, id: o.id, list, preview: (now) => preview(o.id, now) });
    return b;
  }));
}
// A key-press effect shown without typing: G, O and V pressed in turn on a dark board.
const DEMO = ['G', 'O', 'V'].map(byLabel);
const pressPreview = (id, now) => {
  const n = Math.floor(now / 1300);
  return frame({ bg: { effect: 'off' }, press: { ...setup.press, effect: id }, specials: {} }, now, { presses: [{ i: DEMO[n % 3], t0: n * 1300, n }], events: [], hold: {} });
};
tileGrid($('bgTiles'), BACKGROUNDS, (id) => { setup.bg.effect = id; changed(); }, (id, now) => background({ ...setup.bg, effect: id }, now));
tileGrid($('pressTiles'), PRESSES, (id) => { setup.press.effect = id; changed(); }, pressPreview);
const paintTiles = () => { const now = performance.now(); for (const t of tiles) if (t.cv.offsetParent) paintMini(t.cv, t.preview(now)); };
setInterval(() => { if (awake()) paintTiles(); }, 80);

// ---------- special keys ----------
const openColors = new Set();
function segment(options, current, choose) {
  return make('div', { className: 'seg' }, ...options.map(([value, text]) => {
    const b = make('button', { textContent: text });
    b.setAttribute('aria-pressed', value === current);
    b.onclick = () => choose(value);
    return b;
  }));
}
function specialRow(sp) {
  const st = setup.specials[sp.id];
  const sw = make('button', { className: 'switch' });
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', st.on);
  sw.setAttribute('aria-label', sp.name);
  sw.onclick = () => { st.on = !st.on; changed(); };
  const info = make('div', { className: 'info' }, make('b', { textContent: sp.name }), make('span', { className: 'what', textContent: sp.does }));
  if (FN_MAPS[sp.id]) info.append(make('div', { className: 'legend' }, ...FN_MAPS[sp.id].map((g) => { const s = make('span', { textContent: g.label }); s.style.setProperty('--c', g.color); return s; })));
  const ctl = make('div', { className: 'ctl' });
  if (sp.speed) ctl.append(segment([['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], st.speed || 'normal', (v) => { st.speed = v; changed(); }));
  for (const field of ['color', 'color2']) {
    if (!sp[field]) continue;
    const open = sp.id + field, dot = make('button', { className: st[field] === OFF ? 'dot none' : 'dot', title: field === 'color2' ? 'Change the second color' : 'Change color' });
    dot.style.background = st[field];
    dot.setAttribute('aria-label', `Change ${sp.name} ${field === 'color2' ? 'second color' : 'color'}`);
    dot.onclick = () => { const was = openColors.has(open); openColors.clear(); if (!was) openColors.add(open); render(); };
    ctl.append(dot);
  }
  const tryBtn = make('button', { className: 'btn', textContent: sp.kind === 'hold' ? 'Hold to try' : 'Try' });
  if (sp.kind === 'hold') tryBtn.addEventListener('pointerdown', () => holdWhilePointer(sp.id, tryBtn));
  else tryBtn.onclick = () => tryIt(sp.id);
  ctl.append(tryBtn);
  const row = make('div', { className: 'srow' + (st.on ? '' : ' off') }, sw, info, ctl);
  const field = ['color', 'color2'].find((f) => openColors.has(sp.id + f));
  if (!field) return [row];
  const cr = make('div');
  palette(cr, st[field], (c) => { st[field] = c; openColors.clear(); changed(); }, false);
  return [row, cr.lastChild];
}

// ---------- sliders ----------
const sliderSyncs = [];
function slider(el, label, min, max, step, get, set, fmt) {
  const input = make('input', { type: 'range', min, max, step }), out = make('output');
  input.setAttribute('aria-label', label);
  const show = (v) => { out.textContent = fmt(v); input.style.setProperty('--p', ((v - min) / (max - min)) * 100 + '%'); }; // --p: how far the track is filled
  sliderSyncs.push(() => { input.value = get(); show(get()); });
  input.oninput = () => { set(+input.value); show(+input.value); saveSoon(150); }; // the real keyboard follows as you drag
  el.append(make('label', { className: 'slide' }, make('span', { textContent: label }), out, input));
}
const times = (v) => v.toFixed(1) + 'x';
const moreLess = (v) => (v < 0.34 ? 'Less' : v < 0.67 ? 'Normal' : 'More');
slider($('bgSliders'), 'Speed', 0.2, 3, 0.1, () => setup.bg.speed ?? BG_DEFAULTS.speed, (v) => { setup.bg.speed = v; }, times);
slider($('bgSliders'), 'Amount', 0, 1, 0.05, () => setup.bg.amount ?? BG_DEFAULTS.amount, (v) => { setup.bg.amount = v; }, moreLess);
slider($('bgSliders'), 'Brightness', 0.2, 1, 0.05, () => setup.bg.level ?? BG_DEFAULTS.level, (v) => { setup.bg.level = v; }, (v) => Math.round(v * 100) + '%');
slider($('pressSliders'), 'Speed', 0.3, 2.5, 0.1, () => setup.press.speed ?? 1, (v) => { setup.press.speed = v; }, times);

// ---------- brightness of the real keyboard (also FN2 + - and =) ----------
function brightness() {
  const level = setup.brightness ?? 4;
  $('bright').replaceChildren(...[0, 1, 2, 3, 4].map((n) => {
    const b = make('button', { className: n <= level ? 'lit' : '', title: `Brightness ${n + 1} of 5` });
    b.style.height = `${6 + n * 3}px`;
    b.setAttribute('aria-label', `Brightness ${n + 1} of 5`);
    b.setAttribute('aria-pressed', n === level);
    b.onclick = () => { setup.brightness = n; changed(); };
    return b;
  }));
}

// ---------- tabs ----------
function openTab(id) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id));
  document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== id; });
  paintTiles(); // the previews of the part just opened, without waiting for the next tick
}
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => openTab(b.dataset.tab); });

function render() {
  palette($('bgColors'), setup.bg.colors, (v) => { setup.bg.colors = v; changed(); }, true);
  $('bgColors').hidden = setup.bg.effect === 'off';
  palette($('pressColors'), setup.press.colors, (v) => { setup.press.colors = v; changed(); }, true);
  $('pressColors').hidden = setup.press.effect === 'none';
  for (const t of tiles) t.b.setAttribute('aria-pressed', t.id === (t.list === BACKGROUNDS ? setup.bg.effect : setup.press.effect));
  $('bgName').textContent = BACKGROUNDS.find((b) => b.id === setup.bg.effect)?.name ?? '';
  $('pressName').textContent = PRESSES.find((b) => b.id === setup.press.effect)?.name ?? '';
  const groups = [...new Set(SPECIALS.map((s) => s.group))];
  $('specials').replaceChildren(...groups.flatMap((g) => [make('h3', { textContent: g }), make('div', { className: 'group' }, ...SPECIALS.filter((s) => s.group === g).flatMap(specialRow))]));
  brightness();
  for (const sync of sliderSyncs) sync();
}

// ---------- saving (the server passes every change to the real keyboard) ----------
let timer, editVersion = 0, savedVersion = 0, saving = false;
const saveSoon = (ms = 400) => { clearTimeout(timer); timer = setTimeout(save, ms); };
async function save() {
  if (saving || savedVersion === editVersion) return;
  const version = editVersion;
  saving = true;
  try {
    const response = await fetch('/api/setup', { method: 'PUT', body: JSON.stringify(setup) });
    if (!response.ok) throw new Error('Settings save failed');
    savedVersion = version;
    if (version === editVersion) {
      $('saved').textContent = 'Saved';
      setTimeout(() => { if (version === editVersion) $('saved').textContent = ''; }, 1500);
    }
  } catch {
    $('saved').textContent = 'Could not save';
  } finally {
    saving = false;
    if (editVersion !== version) void save();
  }
}
function changed() {
  editVersion++;
  render();
  saveSoon(150);
}

async function load() {
  const version = editVersion;
  if (savedVersion !== version) return;
  const latest = normalize(await (await fetch('/api/setup')).json());
  if (editVersion !== version) return;
  setup = latest;
  render();
}
openTab('bg');
mine = (await (await fetch('/api/colors')).json()) || [];
await load();
wake();
