// What is happening on the keyboard right now: recent presses, one-off events, held keys.
// Shared by the page (the picture) and the server (the real keyboard), so both react the same way.
import { KEYS } from './layout.js';
import { EVENT_MS, FUN_SHOWS } from './effects.js';

export const byCode = (code) => KEYS.find((k) => k.code === code)?.i;
export const byLabel = (label) => KEYS.find((k) => k.label === label).i;
// On the Anne Pro 2, tapping these keys sends the arrows.
export const ARROWS = {
  ArrowUp: ['up', byCode('ShiftRight')], ArrowLeft: ['left', byLabel('FN1')],
  ArrowDown: ['down', byLabel('FN2')], ArrowRight: ['right', byCode('ControlRight')],
};
export const DIGITS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];
export const SHORTCUTS = { KeyC: 'copy', KeyV: 'paste', KeyZ: 'undo', KeyS: 'save' };
const ONCE = { Backspace: 'backspace', Enter: 'enter', Space: 'space', Escape: 'esc', Tab: 'tab' };
const HOLDS = ['fn1', 'fn2', 'cmd', 'shift', 'alt', 'ctrl', 'claude'];
const clamp = (v) => Math.max(0, Math.min(1, v));
export const SLEEP_MS = 15 * 60 * 1000; // lights go off after this long without a key press
export const FUN_AFTER_MS = 30 * 1000;  // quiet this long and small light shows start playing now and then

// One quiet-time light show. Every show plays once before any comes back, and the color is never close to the last one.
export function pickFun(L, count = FUN_SHOWS.length) { // count: only the first so many shows (a keyboard with older code knows fewer)
  L.funBag = (L.funBag || []).filter((id) => FUN_SHOWS.indexOf(id) < count);
  if (!L.funBag.length) {
    L.funBag = FUN_SHOWS.slice(0, count).sort(() => Math.random() - 0.5);
    if (L.funBag.at(-1) === L.lastFun) L.funBag.reverse(); // no repeat across the seam either
  }
  const id = (L.lastFun = L.funBag.pop());
  L.funHue = ((L.funHue ?? Math.random() * 360) + 70 + Math.random() * 220) % 360;
  return { id, i: Math.floor(Math.random() * KEYS.length), hue: L.funHue, flip: Math.random() < 0.5 };
}
const funShow = (L, now) => L.events.push({ ...pickFun(L), t0: now });

export function createLive(now) {
  return {
    presses: [], events: [], caps: false, speed: 0, blaze: 0, idle: 0, battery: 70, bt: 0,
    picking: false, pick: 0, off: false, // picking: FN2 + 6, 7, 9 or 0 was used during this hold; off: lights switched off
    hold: Object.fromEntries(HOLDS.map((h) => [h, 0])),        // 0..1, eased in and out
    holding: Object.fromEntries(HOLDS.map((h) => [h, false])), // what is held right now
    typed: [], lastTyped: now, idleTestUntil: 0,
    lastKey: undefined, // the key pressed before this one (the Trace effect draws from it)
  };
}

// Apply one input. Returns the key that went down, if any (the picture shows it pressed).
//   { t: 'key', code, meta }    a key press; code is a browser key code, arrows included
//   { t: 'led', i }             a key press by position only (keys pressed while FN is held)
//   { t: 'demo', i }            the key-press effect from key i, as a demonstration (FN2 + 6)
//   { t: 'event', id, i, value } battery, bt
//   { t: 'hold', id, on }       fn1, fn2, cmd, shift, alt, ctrl
//   { t: 'claude', working, pulse }  working: a Claude session is running; pulse: one just finished
//   { t: 'caps', on }           { t: 'idle' } (shows the 15 minute sleep for 5 seconds)
export function apply(L, op, now) {
  const event = (id, extra) => L.events.push({ id, t0: now, n: L.count, ...extra });
  const typed = () => { L.typed.push(now); L.lastTyped = now; };
  const press = (i, special) => {
    L.count = (L.count || 0) + 1; // each press takes the next color of your set
    L.presses.push({ i, t0: now, special, from: L.lastKey, n: L.count });
    L.lastKey = i;
  };
  switch (op.t) {
    case 'hold': L.holding[op.id] = op.on; return undefined;
    case 'claude':
      L.holding.claude = op.working;
      L.claudeSince = now;
      if (op.pulse) event('claudeDone', { color: op.pulseColor, half: op.pulseHalf });
      return undefined;
    case 'caps': L.caps = op.on; return undefined;
    case 'idle': L.idleTestUntil = now + 5000; return undefined;
    case 'fun': // one quiet-time light show, right now (the Try button)
      funShow(L, now);
      return undefined;
    case 'event': event(op.id, { i: op.i, value: op.value }); return op.i;
    case 'led': typed(); press(op.i); return op.i;
    case 'demo': press(op.i); return undefined; // shows the key-press effect without counting as typing
    case 'key': {
      let i = byCode(op.code);
      if (ARROWS[op.code]) { event('arrows', { dir: ARROWS[op.code][0] }); i = ARROWS[op.code][1]; }
      if (i === undefined) return undefined;
      typed();
      // special: this key has its own effect, so the regular key-press effect stays off it while that is switched on
      const special = ARROWS[op.code] ? 'arrows' : ONCE[op.code] || (DIGITS.includes(op.code) ? 'numbers' : undefined);
      if (op.meta && SHORTCUTS[op.code]) event(SHORTCUTS[op.code]);
      else press(i, special);
      if (ONCE[op.code]) event(ONCE[op.code]);
      if (DIGITS.includes(op.code) && !op.meta) event('numbers', { i });
      return i;
    }
    default: return undefined;
  }
}

// Move time forward: ease the holds, track typing speed and idle, drop finished effects.
export function step(L, now, dt) {
  for (const id of HOLDS) L.hold[id] = clamp(L.hold[id] + (L.holding[id] ? dt / 70 : -dt / 140));
  if (!L.holding.fn2 && !L.hold.fn2) L.picking = false; // FN2 let go and faded out: the next hold starts on the cheat sheet
  L.pick = L.picking ? clamp(L.pick + dt / 120) : 0;
  L.typed = L.typed.filter((t) => now - t < 1500);
  // Heat: warms up from 4 keys a second (steady typing) to fully red at 11 (very fast typing).
  // Blaze: only past 13 keys a second, which takes spamming the keys. Both drop away quickly when you stop.
  const going = now - (L.typed.at(-1) ?? -1e9) < 400; // stop typing and the heat lets go at once
  const rate = going ? L.typed.length / 1.5 : 0, heat = clamp((rate - 4) / 7), blaze = clamp((rate - 13) / 4);
  L.speed += (heat - L.speed) * Math.min(1, dt / (heat > L.speed ? 500 : 140));
  L.blaze += (blaze - L.blaze) * Math.min(1, dt / (blaze > L.blaze ? 400 : 120));
  if (L.speed < 0.01 && !heat) L.speed = 0;
  if (L.blaze < 0.01 && !blaze) L.blaze = 0;
  if (L.holding.claude && now - L.claudeSince > 30 * 60 * 1000) L.holding.claude = false; // a session that never said it finished
  const quiet = now - L.lastTyped;
  // L.leadFun (the keyboard on Bluetooth): the Mac picks each show and sends it over, so page and keys play the very
  // same one. It starts a little sooner, because the message takes a few seconds and has to beat the keyboard's own.
  const lead = L.leadFun?.();
  if (quiet > FUN_AFTER_MS - (lead ? 6000 : 0) && quiet < SLEEP_MS && now >= (L.nextFun || 0)) { // a small light show every 7 to 16 seconds
    if (lead) lead(pickFun(L, L.kbShows)); else funShow(L, now);
    L.nextFun = now + 7000 + Math.random() * 9000;
  }
  const asleep = quiet > SLEEP_MS || now < L.idleTestUntil;
  L.idle = clamp(L.idle + (asleep ? dt / 2500 : -dt / 250));
  L.presses = L.presses.filter((p) => now - p.t0 < 9000); // room for the slowest speed setting
  L.events = L.events.filter((e) => now - e.t0 < (EVENT_MS[e.id] || 0) * 2); // room for the slow setting
}
