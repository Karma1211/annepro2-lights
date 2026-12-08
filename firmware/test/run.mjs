// Checks the keyboard's own light engine (firmware/tamer/lights.c) against the page's code (studio/effects.js):
// every background, key-press effect and special key is drawn by both and compared light by light.
// Run: node firmware/test/run.mjs      (add a name to see only that effect, e.g. "lava")
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { KEYS } from '../../studio/layout.js';
import { BACKGROUNDS, PRESSES, PRESS_MS, SPECIALS, EVENT_MS, RATE, THEMES, DEFAULT, normalize, frame } from '../../studio/effects.js';
import { encodeSetup } from '../../studio/onboard.js';
import { createLive, apply, step, byCode, byLabel, ARROWS } from '../../studio/live.js';

const here = fileURLToPath(new URL('.', import.meta.url)), bin = tmpdir() + '/annepro2-lights-host';
execFileSync('cc', ['-std=gnu11', '-O1', '-g', '-Wall', '-fsanitize=undefined,address', '-fno-sanitize-recover=undefined', '-o', bin, here + 'host.c'], { stdio: 'inherit' });

const only = process.argv[2];
const LEVELS = [0.4, 0.55, 0.7, 0.85, 1];
const fit = (hex, bright) => { const v = parseInt(hex.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255].map((x) => Math.min(252, Math.round((x * bright) / 4) * 4)); };
const events = Object.keys(EVENT_MS), specialIds = SPECIALS.map((s) => s.id);
const HOLDS = ['fn1', 'fn2', 'cmd', 'shift', 'alt', 'ctrl', 'claude'];
const DIRS = ['left', 'right', 'up', 'down'];
const blank = () => ({ presses: [], events: [], hold: {}, caps: false, speed: 0, blaze: 0, idle: 0, battery: 70, bt: 0, pick: 0, off: false });

// One case: a setup, a state of the keys, and the times to draw it at.
const cases = [];
const add = (name, setup, live, times) => { if (!only || name.includes(only)) cases.push({ name, setup: normalize(setup), live: { ...blank(), ...live }, times }); };
const base = normalize(DEFAULT);
const sets = [THEMES[0].colors, 'rainbow', ['#FF0000'], THEMES[4].colors];

for (const b of BACKGROUNDS) for (const [n, colors] of sets.entries()) for (const amount of n ? [0.5] : [0.5, 0.1, 0.95])
  add(`bg ${b.id} set${n} amount ${amount}`, { ...base, bg: { effect: b.id, colors, amount, speed: n === 1 ? 1.7 : 1, level: n === 2 ? 0.6 : 0.85 } }, {}, [0, 777, 3210, 9999, 20123, 47011, 90500, 240333]);

const dark = { ...base, bg: { effect: 'off', colors: sets[0] } }, solid = { ...base, bg: { effect: 'solid', colors: ['#0040FF'] } };
for (const p of PRESSES) if (p.id !== 'none') for (const [n, o] of [[1, 30], [2, 0], [3, 56], [4, 47]]) {
  const times = Array.from({ length: 14 }, (_, j) => 5000 + Math.round((j * PRESS_MS[p.id]) / 13));
  add(`press ${p.id} key ${o}`, { ...(n % 2 ? dark : solid), press: { effect: p.id, colors: n === 2 ? 'rainbow' : ['#FF0000', '#00FF00', '#0000FF'], speed: n === 3 ? 1.6 : 1 } }, { presses: [{ i: o, t0: 5000, n, from: n === 4 ? 20 : undefined }] }, times.map((t) => (n === 3 ? 5000 + Math.round((t - 5000) / 1.6) : t)));
}
for (const id of events) {
  const ms = EVENT_MS[id];
  for (const v of [0, 1]) {
    const e = { id, t0: 7000, n: 3, i: v ? 23 : 37, flip: !!v, dir: DIRS[v * 2 + (id.length % 2)], value: v ? 15 : 68, hue: v ? 300 : 40 };
    add(`event ${id} ${v}`, v ? solid : dark, { events: [e] }, Array.from({ length: 12 }, (_, j) => 7000 + Math.round((j * ms) / 11)));
  }
}
for (const id of ['backspace', 'enter']) for (const speed of ['fast', 'slow']) {
  const ms = EVENT_MS[id] / RATE[speed], set = { ...dark, specials: { ...dark.specials, [id]: { ...dark.specials[id], speed } } };
  add(`event ${id} ${speed}`, set, { events: [{ id, t0: 7000, n: 3, i: 37 }] }, Array.from({ length: 12 }, (_, j) => 7000 + Math.round((j * ms) / 11)));
}
for (const h of HOLDS) for (const v of [1, 0.4]) add(`hold ${h} ${v}`, { ...base, bg: { effect: 'lava', colors: sets[0] } }, { hold: { [h]: v }, bt: h === 'fn2' ? 2 : 0 }, [1000, 4321]);
for (const speed of ['slow', 'fast']) add(`hold claude ${speed}`, { ...base, bg: { effect: 'lava', colors: sets[0] }, specials: { ...base.specials, claude: { ...base.specials.claude, speed } } }, { hold: { claude: 1 } }, [0, 500, 1234, 2200, 9999, 61234, 3600000]);
add('both assistants over Bluetooth', dark, { hold: { claude: 1 }, splitAssistantColor: true }, [0, 200, 500, 800, 1234, 1900, 2200]);
add('both assistants, working light switched off', { ...dark, specials: { ...dark.specials, claude: { ...dark.specials.claude, on: false } } }, { hold: { claude: 1 }, splitAssistantColor: true }, [500, 1234]);
add('fn2, claude light switched off', { ...solid, specials: { ...solid.specials, claude: { ...solid.specials.claude, on: false } } }, { hold: { fn2: 1 }, bt: 3 }, [1000]);
add('fn2 picking', solid, { hold: { fn2: 1 }, pick: 1 }, [1000]);
add('fn2 picking, lights off', solid, { hold: { fn2: 1 }, pick: 1, off: true }, [1000]);
add('lights off', solid, { off: true }, [1000]);
add('caps', solid, { caps: true }, [1000]);
add('heat', solid, { speed: 0.7 }, [1000, 1030]);
add('blaze', solid, { speed: 1, blaze: 0.8 }, [1000, 1040, 1100]);
add('asleep', solid, { idle: 0.6 }, [1000]);
add('several at once', { ...base, bg: { effect: 'nebula', colors: sets[3] }, press: { effect: 'ripple', colors: sets[0] } },
  { presses: [{ i: 20, t0: 900, n: 5 }, { i: 44, t0: 1100, n: 6 }], events: [{ id: 'backspace', t0: 1000, n: 6 }, { id: 'battery', t0: 800, n: 6, value: 42 }], hold: { shift: 1, cmd: 0.5 }, caps: true, speed: 0.3 }, [1200, 1500, 1900]);

// The same state, as commands for the C program.
const u8 = (v) => (v === undefined ? 255 : v);
function commands(c) {
  const out = ['setup ' + encodeSetup(c.setup).map((b) => b.toString(16).padStart(2, '0')).join(''), 'reset'];
  for (const p of c.live.presses) out.push(`press ${p.i} ${p.t0} ${p.n} ${u8(p.from)} ${p.special ? specialIds.indexOf(p.special) : 255}`);
  for (const e of c.live.events) out.push(`event ${events.indexOf(e.id)} ${e.i ?? 0} ${e.id === 'arrows' ? DIRS.indexOf(e.dir) : e.id === 'battery' ? e.value : e.flip ? 1 : 0} ${e.t0} ${e.n} ${Math.round(((e.hue ?? 190) / 360) * 65536) % 65536}`);
  if (c.live.splitAssistantColor) out.push('assistant 3');
  HOLDS.forEach((h, j) => { if (c.live.hold[h]) out.push(`hold ${j} ${Math.round(c.live.hold[h] * 1024)}`); });
  for (const k of ['pick', 'speed', 'blaze', 'idle']) if (c.live[k]) out.push(`set ${k} ${Math.round(c.live[k] * 1024)}`);
  for (const k of ['caps', 'off']) if (c.live[k]) out.push(`set ${k} 1`);
  if (c.live.bt) out.push(`set bt ${c.live.bt}`);
  for (const t of c.times) out.push(`frame ${t}`);
  return out;
}

const run = spawnSync(bin, { input: cases.flatMap(commands).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
if (run.status !== 0) { console.log(run.stdout.slice(-400)); console.error(run.stderr.slice(0, 3000)); process.exit(1); }
const lines = run.stdout.trim().split('\n');
let at = 0, failed = 0;
const rows = [];
for (const c of cases) {
  let sum = 0, n = 0, worst = 0, off = 0, where = '';
  for (const t of c.times) {
    const mine = lines[at++], js = frame(c.setup, t, c.live, c.live.splitAssistantColor).map((h) => fit(h, LEVELS[c.setup.brightness ?? 4]));
    KEYS.forEach((k, i) => {
      for (let ch = 0; ch < 3; ch++) {
        const d = Math.abs(parseInt(mine.slice(i * 6 + ch * 2, i * 6 + ch * 2 + 2), 16) - js[i][ch]);
        sum += d; n++;
        if (d > worst) { worst = d; where = `t ${t} key ${i} (${k.label}) c ${mine.slice(i * 6, i * 6 + 6)} js ${js[i].map((v) => v.toString(16).padStart(2, '0')).join('')}`; }
        if (d > 16) off++;
      }
    });
  }
  const mean = sum / n, bad = mean > 1.5 || off / n > 0.012;
  if (bad) failed++;
  rows.push({ name: c.name, mean, worst, off: off / n, where, bad });
}
// ---------- the same key presses played into both ----------
// The page's handling of raw key reports lives in studio/keyboard.mjs (onKey, onFnKey, lightKey); this is the same
// logic, so the keyboard's own handling (lights_key and friends) can be checked against it.
function playLive() {
  let setup = normalize({ ...base, bg: { effect: 'nebula', colors: sets[0] }, press: { effect: 'ripple', colors: sets[3] }, specials: { ...base.specials, fun: { on: false } } });
  const L = createLive(0), mods = new Set(), fnAt = {}, cmds = ['setup ' + encodeSetup(setup).map((b) => b.toString(16).padStart(2, '0')).join(''), 'reset'], js = [];
  const MODS = { ShiftLeft: 'shift', ShiftRight: 'shift', MetaLeft: 'cmd', AltLeft: 'alt', AltRight: 'alt', ControlLeft: 'ctrl', ControlRight: 'ctrl' };
  const TAP_ARROW = Object.fromEntries(Object.entries(ARROWS).map(([code, [, i]]) => [i, code]));
  const FN = { [byLabel('FN1')]: 'fn1', [byLabel('FN2')]: 'fn2' }, LIGHT = new Set(['Digit6', 'Digit7', 'Digit9', 'Digit0', 'Minus', 'Equal'].map(byCode));
  const lists = { 5: ['bg', BACKGROUNDS.filter((x) => x.id !== 'off')], 6: ['press', PRESSES.filter((x) => x.id !== 'none')] };
  let last = 0;
  const ops = {
    key(led, down, tap, layer, now) {
      const k = KEYS[led];
      L.lastTyped = now;
      if (MODS[k.code] && !tap) { down ? mods.add(led) : mods.delete(led); for (const id of ['shift', 'cmd', 'alt', 'ctrl']) L.holding[id] = [...mods].some((i) => MODS[KEYS[i].code] === id); return; }
      if (!down || (!tap && (k.code === null || k.code === 'CapsLock')) || (layer === 2 && LIGHT.has(led))) return;
      if (layer) return apply(L, { t: 'led', i: led }, now);
      const code = (tap && TAP_ARROW[led]) || k.code;
      if (code) apply(L, { t: 'key', code, meta: L.holding.cmd }, now);
    },
    fnkey(led, down, now) { L.lastTyped = now; if (down) fnAt[FN[led]] = now; else { delete fnAt[FN[led]]; L.holding[FN[led]] = false; } },
    layers(bits) { L.holding.fn1 = !!(bits & 2); L.holding.fn2 = !!(bits & 4); if (!(bits & 2)) delete fnAt.fn1; if (!(bits & 4)) delete fnAt.fn2; },
    lightkey(n, now) {
      L.lastTyped = now;
      if ([1, 2, 5, 6].includes(n)) L.picking = true;
      if (n === 2) { L.off = !L.off; return; }
      if (lists[n]) {
        const [part, list] = lists[n];
        setup = { ...setup, [part]: { ...setup[part], effect: list[(list.findIndex((x) => x.id === setup[part].effect) + 1) % list.length].id } };
        if (n === 6) apply(L, { t: 'demo', i: byCode('KeyH') }, now);
      } else if (n === 1) setup = { ...setup, bg: { ...setup.bg, colors: THEMES[(THEMES.findIndex((t) => JSON.stringify(t.colors) === JSON.stringify(setup.bg.colors)) + 1) % THEMES.length].colors } };
      else setup = { ...setup, brightness: Math.max(0, Math.min(4, (setup.brightness ?? 4) + (n === 4 ? 1 : -1))) };
      L.off = false;
    },
    battery(v, now) { L.lastTyped = now; L.events = L.events.filter((e) => e.id !== 'battery'); if (v !== 255) { L.battery = v; apply(L, { t: 'event', id: 'battery', value: v }, now); } },
    bt(slot, now) { L.lastTyped = now; L.bt = slot; apply(L, { t: 'event', id: 'bt', i: byCode('Digit' + (slot || 5)) }, now); },
    tick(now) {
      const gap = now - last;
      for (const id in fnAt) if (now - fnAt[id] >= 140) L.holding[id] = true;
      step(L, now, gap > 500 ? 33 : gap);
      last = now;
      js.push(frame(setup, now, L).map((h) => fit(h, LEVELS[setup.brightness ?? 4])));
    },
  };
  const k = (label) => byLabel(label), script = [
    [1000, 'key', k('A'), 1, 0, 0], [1100, 'key', byCode('Backspace'), 1, 0, 0], [1200, 'key', k('5'), 1, 0, 0],
    [1300, 'key', byCode('ShiftLeft'), 1, 0, 0], [1350, 'key', k('K'), 1, 0, 0], [1500, 'key', byCode('ShiftLeft'), 0, 0, 0],
    [1600, 'key', k('FN1'), 1, 1, 0], [1650, 'key', byCode('ShiftRight'), 1, 1, 0], [1700, 'key', byCode('MetaLeft'), 1, 0, 0], [1750, 'key', k('C'), 1, 0, 0], [1900, 'key', byCode('MetaLeft'), 0, 0, 0],
    [1950, 'key', byCode('Enter'), 1, 0, 0], [1980, 'key', byCode('Space'), 1, 0, 0], [2000, 'fnkey', k('FN2'), 1], [2200, 'layers', 4], [2250, 'key', k('W'), 1, 0, 2],
    [2300, 'key', k('7'), 1, 0, 2], [2300, 'lightkey', 5], [2500, 'lightkey', 6], [2600, 'lightkey', 1], [2700, 'battery', 68], [2800, 'lightkey', 3],
    [2900, 'bt', 2], [3000, 'lightkey', 2], [3200, 'lightkey', 2], [3300, 'fnkey', k('FN2'), 0], [3300, 'layers', 0], [3400, 'key', byCode('Escape'), 1, 0, 0],
    [3450, 'key', byCode('ControlLeft'), 1, 0, 0], [3700, 'key', byCode('ControlLeft'), 0, 0, 0], [3750, 'key', byCode('Tab'), 1, 0, 0],
    ...Array.from({ length: 30 }, (_, j) => [4000 + j * 55, 'key', k('QWERTYUIOP'[j % 10]), 1, 0, 0]), [6000, 'caps', 1], [6300, 'caps', 0],
  ];
  let at = 0;
  for (let now = 990; now <= 7500; now += 33) {
    for (; at < script.length && script[at][0] <= now; at++) {
      const [t, op, ...args] = script[at], timed = !['layers', 'caps'].includes(op);
      if (op === 'caps') L.caps = !!args[0]; else ops[op](...args, t);
      cmds.push([op, ...args, ...(timed ? [t] : [])].join(' '));
    }
    ops.tick(now);
    cmds.push('tick ' + now);
  }
  cmds.push('state');
  const run = spawnSync(bin, { input: cmds.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
  if (run.status !== 0) { console.error(run.stderr.slice(0, 3000)); process.exit(1); }
  const out = run.stdout.trim().split('\n'), state = out.pop();
  let sum = 0, n = 0, worst = 0, where = '', far = 0;
  js.forEach((f, j) => KEYS.forEach((key, i) => { for (let ch = 0; ch < 3; ch++) {
    const d = Math.abs(parseInt(out[j].slice(i * 6 + ch * 2, i * 6 + ch * 2 + 2), 16) - f[i][ch]);
    sum += d; n++; if (d > 16) far++;
    if (d > worst) { worst = d; where = `t ${990 + j * 33} key ${i} (${key.label}) c ${out[j].slice(i * 6, i * 6 + 6)} js ${f[i].map((v) => v.toString(16).padStart(2, '0')).join('')}`; }
  } }));
  const want = [BACKGROUNDS.findIndex((x) => x.id === setup.bg.effect), PRESSES.findIndex((x) => x.id === setup.press.effect), setup.brightness ?? 4, L.off ? 1 : 0, THEMES.findIndex((t) => JSON.stringify(t.colors) === JSON.stringify(setup.bg.colors))].join(' ');
  const bad = sum / n > 1.5 || far / n > 0.012 || state !== want;
  rows.push({ name: `live keys, ${js.length} frames (setup ${state === want ? 'same' : 'C ' + state + ' vs ' + want})`, mean: sum / n, worst, off: far / n, where, bad });
  if (bad) failed++;
}
if (!only || 'live'.includes(only)) playLive();

for (const r of rows) if (r.bad || only) console.log(`${r.bad ? 'DIFFERS' : 'ok     '} ${r.name.padEnd(34)} mean ${r.mean.toFixed(2).padStart(6)}  worst ${String(r.worst).padStart(3)}  far off ${(r.off * 100).toFixed(1).padStart(5)}%  ${r.where}`);
const all = rows.reduce((a, r) => a + r.mean, 0) / rows.length;
console.log(`${rows.length} cases, ${rows.length - failed} match, ${failed} differ. Average difference ${all.toFixed(2)} of 255 per light.`);
process.exit(failed ? 1 : 0);
