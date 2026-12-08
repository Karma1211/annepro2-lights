// Runs your light setup on the real keyboard over USB, for as long as the server is running,
// and streams the very same frames to the page so its picture matches the keys exactly.
// The keyboard (firmware/tamer/keymap.c lists every message) takes colors and reports what you press.
import HID from 'node-hid';
import { readFileSync, writeFileSync } from 'node:fs';
import { glob, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { KEYS } from './layout.js';
import { CODEX_COLOR, DEFAULT, THEMES, BACKGROUNDS, PRESSES, SPECIALS, normalize, frame, background } from './effects.js';
import { encodeSetup } from './onboard.js';
import { createLive, apply, step, byCode, byLabel, ARROWS } from './live.js';

const LEVELS = [0.4, 0.55, 0.7, 0.85, 1]; // FN2 + - and FN2 + = step through these
const FN_SHOW_MS = 140; // an FN key held this long shows its keys; shorter presses are arrow taps

const L = createLive(performance.now());
// How many quiet-time shows the keyboard's own code knows. It says so when it joins over the cable; until it has,
// the Mac only sends it the first 9 over Bluetooth (the ones every version of its code has).
const INFO = new URL('../keyboard-info.json', import.meta.url);
try {
  const info = JSON.parse(readFileSync(INFO, 'utf8'));
  L.kbShows = info.shows;
  L.kbSplit = !!info.split;
  L.kbIndependent = !!info.independent;
} catch { /* not told yet */ }
L.kbShows ||= 9;
let setup = DEFAULT, dev = null, lightsOn = true;
let rev = 0; // goes up when the keyboard itself changes the setup, so the page reloads it
let saveSetup = () => {};
// For checking health: joins above 1 or a big gap mean the Mac side stalled and the keyboard fell back to its own light.
const stats = { keyReports: 0, joins: 0, worstGapMs: 0, stalls: 0, ticks: 0, late40: 0, late50: 0, battery: null }; // late40 / late50: frames more than 7 / 17 ms late

export const onChange = (fn) => { saveSetup = fn; };
export function setSetup(s) {
  const next = normalize(s);
  if (started && !dev) {
    if (setup.bg.effect !== next.bg.effect) effectRetries.delete(2);
    if (setup.press.effect !== next.press.effect) effectRetries.delete(25);
  }
  setup = next;
  if (!started && !dev) kbBlob = encodeSetup(setup);
  sendSetup();
  started = true;
  render();
}

function send(bytes) {
  const buf = new Array(33).fill(0); // report id 0, then 32 bytes
  bytes.forEach((b, n) => { buf[n + 1] = b; });
  dev.write(buf);
}
// The keyboard runs these same lights by itself whenever the Mac is not driving it (Bluetooth, a charger,
// this server off), so it gets the setup every time it changes and keeps it in its own storage.
let kbBlob = null, changedOffCable = false, started = false;
const effectRetries = new Map(); // the setup the keyboard is known to have; changed here since, with the cable out
function sendSetup() {
  if (!dev) { changedOffCable = started; return; } // not the setup loaded when this server starts
  const b = encodeSetup(setup);
  try {
    for (let off = 0; off < b.length; off += 29) send([4, off, Math.min(29, b.length - off), ...b.slice(off, off + 29)]);
    send([5, lightsOn ? 0 : 1]);
    kbBlob = b;
    changedOffCable = false;
    effectRetries.clear();
  } catch { drop(); changedOffCable = true; }
}
export function flashMode() {
  if (!dev) return false;
  send([0x7f, 0x42, 0x4f, 0x4f, 0x54]);
  return true;
}

// ---------- which keys look pressed (for the page's picture) ----------
const pressedUntil = new Map(), heldMods = new Set(), fnTimers = {};
const HOLD_KEY = { fn1: byLabel('FN1'), fn2: byLabel('FN2'), cmd: byCode('MetaLeft'), shift: byCode('ShiftLeft'), alt: byCode('AltLeft'), ctrl: byCode('ControlLeft') };
const mark = (i) => { if (i !== undefined) pressedUntil.set(i, performance.now() + 140); };
function pressedNow(now) {
  const down = new Set(heldMods);
  for (const [i, until] of pressedUntil) until > now ? down.add(i) : pressedUntil.delete(i);
  for (const id in HOLD_KEY) if (L.holding[id] && !(heldMods.size && ['cmd', 'shift', 'alt', 'ctrl'].includes(id))) down.add(HOLD_KEY[id]);
  return [...down];
}

// Something done on the page: a click on the picture, a Try button, or typing while no keyboard is plugged in.
export const input = (op) => { mark(apply(L, op, performance.now())); render(); };

// ---------- Claude sessions (the hooks in ~/.claude/settings.json call this) ----------
const sessions = new Map();
const CLAUDE_ACTIVITY = new URL('../claude-activity.json', import.meta.url);
const pendingPulses = [];
try {
  for (const [id, started] of JSON.parse(readFileSync(CLAUDE_ACTIVITY, 'utf8'))) {
    if (Date.now() - started < 30 * 60 * 1000) sessions.set(id, { provider: 'claude', started });
  }
} catch { /* no saved activity */ }
if (sessions.size) apply(L, { t: 'claude', working: true }, performance.now());
const currentAssistant = () => [...sessions.values()].at(-1)?.provider;
const workState = () => {
  if (L.bothAssistants && L.kbSplit) return 3;
  const active = currentAssistant();
  return active === 'codex' && L.kbIndependent ? 17 : active ? 1 : 0;
};
const bothAssistants = () => new Set([...sessions.values()].map(({ provider }) => provider)).size === 2;
// Claude's Stop hook runs alongside other stop hooks. The desktop stays busy until they all finish.
const claudeFinishing = new Map();
async function afterClaudeStop(id, since, waitingForHooks = true) {
  const root = join(homedir(), '.claude', 'projects');
  const name = id + '.jsonl';
  for await (const path of glob('*/' + name, { cwd: root })) {
    const file = await open(join(root, path));
    try {
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(262144, size));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
      for (const line of buffer.subarray(0, bytesRead).toString().split('\n').reverse()) {
        if (!line.includes('"stop_hook_summary"') && !line.includes('[Request interrupted by user')) continue;
        try {
          const record = JSON.parse(line);
          if (Date.parse(record.timestamp) < since || !record.timestamp) continue;
          if (record.type === 'user' && !record.isSidechain && line.includes('[Request interrupted by user')) return true;
          if (waitingForHooks && record.type === 'system' && record.subtype === 'stop_hook_summary') return true;
        } catch { /* the read can begin inside a record */ }
      }
    } finally { await file.close(); }
    return false;
  }
  return waitingForHooks; // A hook without a local transcript can report the finish directly.
}
function waitForClaudeStop(id, key, who, started) {
  if (claudeFinishing.has(key)) return;
  const token = Date.now();
  claudeFinishing.set(key, token);
  async function check() {
    if (claudeFinishing.get(key) !== token) return;
    let finished = Date.now() - token > 180000;
    try { finished ||= await afterClaudeStop(id, started); } catch { /* retry until the transcript is available */ }
    if (claudeFinishing.get(key) !== token) return;
    if (!finished) { setTimeout(check, 750); return; }
    claudeFinishing.delete(key);
    finishAssistant('done', who, 'claude');
  }
  void check();
}
async function checkClaudeInterruptions() {
  try {
    for (const [key, session] of sessions) {
      if (session.provider !== 'claude' || claudeFinishing.has(key)) continue;
      const id = key.slice('claude:'.length);
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
      if (await afterClaudeStop(id, session.started, false) && sessions.get(key) === session) {
        finishAssistant('done', { session_id: id }, 'claude');
      }
    }
  } catch { /* Claude may still be writing or moving a transcript */ }
  finally { setTimeout(checkClaudeInterruptions, 2000); }
}
setTimeout(checkClaudeInterruptions, 0);
export function assistant(state, who = {}, provider) {
  const id = who.session_id || 'unknown';
  const key = provider + ':' + id;
  if (provider === 'claude' && /^[0-9a-f-]{36}$/i.test(id)) {
    if (state === 'working') claudeFinishing.delete(key);
    else if (sessions.has(key)) {
      waitForClaudeStop(id, key, who, sessions.get(key).started - 1000);
      return { go: 1 };
    }
  }
  return finishAssistant(state, who, provider);
}
function finishAssistant(state, who, provider) {
  const id = who.session_id || 'unknown', cwd = who.cwd || '', now = Date.now();
  // The memory plugin runs its own background Claude sessions. Those are not you working with Claude.
  if (cwd.includes('/.claude-mem')) return SKIP;
  for (const [k, session] of sessions) if (now - session.started > 30 * 60 * 1000) sessions.delete(k); // never said it finished
  console.log(new Date().toISOString(), provider, state, id.slice(0, 8), cwd);
  const key = provider + ':' + id;
  const previous = currentAssistant(), wasSplit = L.bothAssistants;
  if (state === 'done' && !sessions.has(key)) return SKIP;
  sessions.delete(key);
  if (state === 'working') sessions.set(key, { provider, started: now });
  const active = currentAssistant();
  const finished = state === 'done' && !who.silent && ![...sessions.values()].some((session) => session.provider === provider);
  if (provider === 'claude') {
    const activity = [...sessions].filter(([, session]) => session.provider === 'claude').map(([id, session]) => [id, session.started]);
    try { writeFileSync(CLAUDE_ACTIVITY, JSON.stringify(activity)); } catch (error) { console.error(error.message); }
  }
  const pulseCode = provider === 'codex' ? 12 : 4;
  if (state === 'working') {
    const queued = pendingPulses.findIndex(({ code }) => code === pulseCode);
    if (queued >= 0) pendingPulses.splice(queued, 1);
  }
  if (finished && courier() && L.kbIndependent) pendingPulses.push({ code: pulseCode, at: performance.now() });
  L.bothAssistants = bothAssistants();
  L.assistantColor = (active || provider) === 'codex' ? CODEX_COLOR : undefined;
  if (previous || active || finished) apply(L, { t: 'claude', working: !!active, pulse: finished, pulseColor: provider === 'codex' ? CODEX_COLOR : setup.specials.claude.color, pulseHalf: active && (provider === 'codex' ? 'bottom' : 'top') }, performance.now());
  render();
  return previous === active && wasSplit === L.bothAssistants && !finished ? { go: 1 } : forBluetooth(finished && !L.kbIndependent && !active ? 2 : workState());
}
// ---------- the keyboard on Bluetooth (cable out) ----------
// With the cable out the keyboard runs its own lights. The only way to tell it anything is a slow line through its
// Bluetooth chip, and the only way to learn which keys are pressed is to read them from macOS. This server may do
// neither (no Input Monitoring), a Claude hook may, so each hook leaves a courier running (studio/tools/kblink.c):
// it asks here every second what to send, and reports the Anne Pro's key presses. With that the page keeps
// matching the keys for setup, work lights and key effects. Quiet-time shows run on the keyboard.
// What it cannot know: FN1 / FN2 being held (the keyboard tells nobody over Bluetooth).
const SKIP = { skip: 1 }, hex = (bytes) => bytes.map(hex2).join('');
// The installed firmware already accepts a patch to the saved working-light color.
const assistantColorOffset = 46 + SPECIALS.length + SPECIALS.findIndex((special) => special.id === 'claude') * 3;
let btAssistantColor, restoreAssistantColorAt = 0, workingRepeats = 0;
let courierSeen = -1e9, courierHasKeyboard = false, claudeDue = null, lastClaude = 0, capsGuessUntil = 0;
const courier = () => (!dev || L.bt > 0) && courierHasKeyboard && performance.now() - courierSeen < 15000; // the line to the keyboard is up
function forBluetooth(done) {
  if (!dev || L.bt) {
    claudeDue = '01' + hex2(done);
    workingRepeats = 2;
  }
  restoreAssistantColorAt = done === 2 && L.assistantColor ? performance.now() + 10000 : 0;
  return { go: 1 };
}
// The courier asks: anything for the keyboard? (caps: the Mac's Caps Lock, bt: the courier has the keyboard open)
export function linkPoll(caps, bt) {
  const now = performance.now(), send = [];
  courierSeen = now;
  courierHasKeyboard = bt;
  if (!courier()) {
    btAssistantColor = undefined;
    return {};
  }
  capsReal = caps;
  if (now > capsGuessUntil) L.caps = caps;
  const codex = currentAssistant() === 'codex' || now < restoreAssistantColorAt;
  const color = codex && setup.specials.claude.on ? CODEX_COLOR : setup.specials.claude.color;
  if (!L.kbIndependent && color !== btAssistantColor) {
    const rgb = color.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
    send.push('02' + hex([assistantColorOffset, ...rgb]));
  }
  if (!claudeDue && workState() && now - lastClaude > 45000) {
    claudeDue = '01' + hex2(workState());
    workingRepeats = 0;
  }
  // Finish pulses are a one-time visual event. Never replay them after a lost connection.
  while (pendingPulses.length && now - pendingPulses[0].at > 5000) pendingPulses.shift();
  const pulse = pendingPulses.shift()?.code;
  if (pulse) {
    send.push('01' + hex2(workState() | pulse));
    lastClaude = now;
  } else if (claudeDue && now - lastClaude > 2500) {
    send.push(claudeDue === '0102' && !L.kbIndependent ? claudeDue : '01' + hex2(workState()));
    lastClaude = now;
    if (workingRepeats > 0) workingRepeats--;
    else claudeDue = null;
  }
  if (offDue) { send.push('03' + (lightsOn ? '00' : '01')); offDue = false; }
  if (!send.length && (changedOffCable || effectRetries.size)) {
    const b = encodeSetup(setup);
    const last = b.length - 1; // firmware seals its own checksum
    const offset = b.findIndex((value, i) => i < last && value !== kbBlob?.[i]);
    if (offset < 0) {
      changedOffCable = false;
      for (const [index, retry] of effectRetries) {
        if (b[index] !== retry.value || now - retry.at > 8000) { effectRetries.delete(index); continue; }
        if (now - retry.at < 2200) continue;
        send.push('02' + hex([index, retry.value]));
        effectRetries.delete(index);
        break;
      }
    }
    else {
      let end = offset + 1;
      while (end < last && end - offset < 16 && b[end] !== kbBlob?.[end]) end++;
      send.push('02' + hex([offset, ...b.slice(offset, end)]));
    }
  }
  return { send };
}
// The courier says: the keyboard has this message now. A light show starts on the page at the same moment.
export function linkSent(message) {
  courierSeen = performance.now();
  if (message.startsWith('01')) {
    const pulse = parseInt(message.slice(2), 16) & 12;
    if (message === claudeDue || (pulse && claudeDue === '01' + hex2(parseInt(message.slice(2), 16) & ~12))) claudeDue = null;
    lastClaude = performance.now();
  }
  if (message.startsWith('02') && changedOffCable) {
    const bytes = message.match(/../g).map((part) => parseInt(part, 16));
    const [, offset, ...data] = bytes;
    kbBlob ||= [];
    const wanted = encodeSetup(setup);
    data.forEach((value, i) => {
      const index = offset + i;
      if ((index === 2 || index === 25) && value !== kbBlob[index] && value === wanted[index]) {
        effectRetries.set(index, { value, at: performance.now() });
      }
      kbBlob[index] = value;
    });
  }
  const colorPrefix = '02' + hex2(assistantColorOffset);
  if (message.length === 10 && message.startsWith(colorPrefix)) {
    btAssistantColor = '#' + message.slice(4).toUpperCase();
  }

}
// The keyboard itself, over Bluetooth, about what macOS cannot see: FN1 / FN2, layers, the light keys, keys pressed
// while FN is held. It packs that into the spare byte of its keyboard reports (firmware/tamer/keymap.c, report());
// the courier passes each byte on, and here it becomes the same message the cable would have carried.
let btLayers = 0, btHead = 0, offDue = false;
const FN_LEDS = [byCode('CapsLock'), byLabel('FN1'), byLabel('FN2')];
function fromKeyboard(...bytes) {
  if (bytes[0] === 0x10) btLayers = bytes[1];
  onReport(Uint8Array.from([...bytes, ...Array(32 - bytes.length).fill(0)]));
  render();
}
export function linkByte(b) {
  if (dev || !(b > 0)) return;
  const type = (b >> 4) & 7, x = b & 15;
  if (b & 0x80) {
    btHead = 0;
    if (type === 1) fromKeyboard(0x15, FN_LEDS[x >> 1], x & 1);
    else if (type === 2) fromKeyboard(0x10, x);
    else if (type === 3) fromKeyboard(0x11, 3, x);
    else if (type === 4) fromKeyboard(0x11, 2, x);
    else if (type === 5 && x === 15) fromKeyboard(0x11, 1, 255);
    else if (type === 5 || type === 6) btHead = b; // one more byte follows
  } else if ((b & 0x40) && btHead) {
    const head = btHead & 15, d = b & 63;
    if (((btHead >> 4) & 7) === 5) fromKeyboard(0x11, 1, (head << 6) | d);
    else fromKeyboard(0x12, d, head & 1, (head >> 1) & 1, ((head >> 2) & 3) + 1);
    btHead = 0;
  }
}
// A key of the Anne Pro went down or up, as macOS sees it over Bluetooth (USB HID usage numbers).
const USAGE = { 40: 'Enter', 41: 'Escape', 42: 'Backspace', 43: 'Tab', 44: 'Space', 45: 'Minus', 46: 'Equal', 47: 'BracketLeft', 48: 'BracketRight', 49: 'Backslash', 51: 'Semicolon', 52: 'Quote', 54: 'Comma', 55: 'Period', 56: 'Slash', 57: 'CapsLock', 224: 'ControlLeft', 225: 'ShiftLeft', 226: 'AltLeft', 227: 'MetaLeft', 228: 'ControlRight', 229: 'ShiftRight', 230: 'AltRight' };
for (let u = 4; u <= 29; u++) USAGE[u] = 'Key' + String.fromCharCode(61 + u);
for (let u = 30; u <= 39; u++) USAGE[u] = 'Digit' + ((u - 29) % 10);
const ARROW_USAGE = { 79: 'ArrowRight', 80: 'ArrowLeft', 81: 'ArrowDown', 82: 'ArrowUp' };
export function linkKey(usage, down) {
  if (dev || (btLayers & 6)) return; // on the cable, and while FN is held, the keyboard itself says what is pressed
  const now = performance.now();
  if (ARROW_USAGE[usage]) onKey(KEYS[ARROWS[ARROW_USAGE[usage]][1]], down, true, 0, now); // an arrow: the tapped Shift, FN1, FN2 or Ctrl
  else if (usage >= 58 && usage <= 69) onKey(KEYS[usage - 57], down, false, 1, now);    // F1 to F12: FN1 + that number key
  else if (usage === 76) onKey(KEYS[byCode('Backspace')], down, false, 1, now);         // Delete: FN1 + Backspace
  else if (USAGE[usage]) onKey(KEYS[byCode(USAGE[usage])], down, usage === 57, 0, now);
  else return;
  render();
}

// ---------- what the keyboard tells us ----------
const MODS = { ShiftLeft: 'shift', ShiftRight: 'shift', MetaLeft: 'cmd', AltLeft: 'alt', AltRight: 'alt', ControlLeft: 'ctrl', ControlRight: 'ctrl' };
const TAP_ARROW = Object.fromEntries(Object.entries(ARROWS).map(([code, [, i]]) => [i, code])); // tapped Shift, FN1, FN2, Ctrl
// Caps is left out: a Caps Lock tap would flash the FN1 keys. Held Caps still shows them once the keyboard switches layer.
// FN2 + these change the lights. They make no key-press effect of their own, so the change itself is what you see.
const LIGHT_KEYS = new Set(['Digit5', 'Digit6', 'Digit7', 'Digit9', 'Digit0', 'Minus', 'Equal'].map(byCode));
const FN_OF = { [byLabel('FN1')]: 'fn1', [byLabel('FN2')]: 'fn2' };
let capsReal = false, capsGuess; // what the Mac last said, and the timer that undoes a wrong guess

function onKey(k, down, tap, layer, now) {
  if (!k) return;
  if (MODS[k.code] && !tap) { // a modifier being held
    down ? heldMods.add(k.i) : heldMods.delete(k.i);
    for (const id of ['shift', 'cmd', 'alt', 'ctrl']) L.holding[id] = [...heldMods].some((i) => MODS[KEYS[i].code] === id);
    return;
  }
  if (!down) return;
  if (!tap && (k.code === null || k.code === 'CapsLock')) return; // FN1, FN2 or Caps held: the layer report covers it
  stats.keyReports++;
  mark(k.i);
  if (tap && k.code === 'CapsLock') { // flip the lights now; the Mac's own answer takes another 100 ms or so
    L.caps = !L.caps;
    capsGuessUntil = now + 2500;
    clearTimeout(capsGuess);
    capsGuess = setTimeout(() => { L.caps = capsReal; render(); }, dev ? 600 : 2500); // over Bluetooth the Mac's answer comes with the courier's next call

  }
  if (layer === 2 && LIGHT_KEYS.has(k.i)) return;
  if (layer) return apply(L, { t: 'led', i: k.i }, now);
  const code = (tap && TAP_ARROW[k.i]) || k.code;
  if (code) apply(L, { t: 'key', code, meta: L.holding.cmd }, now);
}

// An FN key going down or up, reported the instant it happens. The keyboard itself only switches
// layer after 200 ms, so waiting for that made the FN cheat sheet feel slow.
function onFnKey(i, down) {
  const id = FN_OF[i];
  if (!id) return;
  clearTimeout(fnTimers[i]);
  if (down) fnTimers[i] = setTimeout(() => { L.holding[id] = true; render(); }, FN_SHOW_MS);
  else L.holding[id] = false;
}

// The lights on or off from the page (what FN2 + 0 does on the keyboard).
export function lights(on) {
  if (!!on === lightsOn) return;
  lightsOn = !!on;
  L.off = !lightsOn;
  offDue = !dev;
  sendSetup();
}
// FN2 + 6, 7, 9, 0, -, = while the Mac runs the lights.
function lightKey(n) {
  // 9, 0, 7, 6: from here until FN2 is let go, the board shows the lights and only 6, 7, 9 and 0 stay lit.
  if ([1, 2, 5, 6].includes(n)) L.picking = true;
  if (n === 2) { lightsOn = !lightsOn; L.off = !lightsOn; offDue = !dev; sendSetup(); return; }
  if (n === 7) { // FN2 + 5: the Claude light on or off
    setup = { ...setup, specials: { ...setup.specials, claude: { ...setup.specials.claude, on: !setup.specials.claude.on } } };
    rev++;
    saveSetup(setup);
    sendSetup();
    return;
  }
  if (n === 5 || n === 6) { // FN2 + 7: next background. FN2 + 6: next key-press effect.
    const part = n === 5 ? 'bg' : 'press', list = (n === 5 ? BACKGROUNDS : PRESSES).filter((x) => x.id !== 'off' && x.id !== 'none');
    const at = list.findIndex((x) => x.id === setup[part].effect);
    setup = { ...setup, [part]: { ...setup[part], effect: list[(at + 1) % list.length].id } };
    if (n === 6) apply(L, { t: 'demo', i: byCode('KeyH') }, performance.now()); // play the new key-press effect once, from the middle
  } else
  if (n === 1) { // next colors for the background
    const at = THEMES.findIndex((t) => JSON.stringify(t.colors) === JSON.stringify(setup.bg.colors));
    setup = { ...setup, bg: { ...setup.bg, colors: THEMES[(at + 1) % THEMES.length].colors } };
  } else {
    const level = Math.max(0, Math.min(LEVELS.length - 1, (setup.brightness ?? LEVELS.length - 1) + (n === 4 ? 1 : -1)));
    setup = { ...setup, brightness: level };
  }
  lightsOn = true;
  L.off = false;
  rev++;
  saveSetup(setup);
  sendSetup();
}

// The keyboard just joined and says what was changed on it with the FN2 keys while the Mac was away:
// [0x17, changed, background, key-press effect, brightness, lights off, color set, own frames (2 bytes)].
function joined(d) {
  stats.ownFrames = d[7] | (d[8] << 8);
  if (d[10] && (d[10] !== L.kbShows || !!d[11] !== L.kbSplit || (d[11] > 1) !== L.kbIndependent)) {
    L.kbShows = d[10];
    L.kbSplit = !!d[11];
    L.kbIndependent = d[11] > 1;
    try { writeFileSync(INFO, JSON.stringify({ shows: L.kbShows, split: L.kbSplit, independent: L.kbIndependent })); } catch { /* next time */ }
  }
  if (d[1]) {
    setup = normalize({
      ...setup,
      bg: { ...setup.bg, effect: BACKGROUNDS[d[2]]?.id ?? setup.bg.effect, ...(THEMES[d[6]] && { colors: THEMES[d[6]].colors }) },
      press: { ...setup.press, effect: PRESSES[d[3]]?.id ?? setup.press.effect },
      brightness: Math.min(LEVELS.length - 1, d[4]),
      specials: { ...setup.specials, claude: { ...setup.specials.claude, on: !!d[9] } },
    });
    rev++;
    saveSetup(setup);
  }
  lightsOn = !d[5];
  L.off = !lightsOn;
  sendSetup();
}

// A check of the keyboard's own light engine: it draws the background at a given clock and sends the colors back.
let check = null;
export function askOnboard(clock, plain = true) {
  return new Promise((resolve, reject) => {
    if (!dev) return reject(new Error('keyboard not connected'));
    check = { colors: [], resolve, timer: setTimeout(() => { check = null; reject(new Error('no answer from the keyboard')); }, 2000) };
    const t = clock >>> 0;
    send([6, t & 255, (t >>> 8) & 255, (t >>> 16) & 255, t >>> 24, plain ? 1 : 0]);
  });
}
function checkAnswer(d) {
  if (!check) return;
  if (d[0] === 0x19) { check.ms8 = d[1]; return; }
  for (let j = 0; j < d[2]; j++) check.colors[d[1] + j] = [d[3 + j * 3], d[4 + j * 3], d[5 + j * 3]];
  if (check.colors.filter(Boolean).length < KEYS.length) return;
  clearTimeout(check.timer);
  check.resolve({ ms8: check.ms8, colors: check.colors, setup, bright: LEVELS[setup.brightness ?? LEVELS.length - 1] });
  check = null;
}
// The keyboard's own picture of the background at a clock, next to this code's picture of it.
export async function checkOnboard(clock, plain) {
  const a = await askOnboard(clock, plain), want = background(a.setup.bg, clock).map((c) => fit(c, a.bright));
  let worst = 0, sum = 0;
  a.colors.forEach((c, i) => c.forEach((v, ch) => { const d = Math.abs(v - want[i][ch]); sum += d; worst = Math.max(worst, d); }));
  return { background: a.setup.bg.effect, msPerFrame: a.ms8 / 8, worst, mean: sum / (KEYS.length * 3), keyboard: a.colors.map((c) => c.map(hex2).join('')).join(' '), page: want.map((c) => c.map(hex2).join('')).join(' ') };
}
// Tell the keyboard's own engine a key moved, without typing anything (for checks).
export const simKey = (led, down = 1, tap = 0, layer = 0) => { if (dev) send([7, led, down, tap, layer]); };
// Stop sending colors for a while, so the keyboard takes over by itself (for checks).
let pausedUntil = 0;
export const pause = (ms) => { pausedUntil = performance.now() + ms; };
// Make the keyboard look unplugged for a while: the Mac goes silent and the keyboard sees USB as suspended, the
// state a pulled cable leaves it in (for checks; the Mac comes back a little after the keyboard does).
export const unplug = (ms) => { if (!dev) return; pause(ms + 1500); send([8, Math.round(ms / 100)]); };

// For checks: send any message; with `first`, wait for the answer that starts with that byte.
let waiting = null;
export const raw = (bytes, first) => new Promise((resolve, reject) => {
  if (!dev) return reject(new Error('keyboard not connected'));
  if (first === undefined) { send(bytes); return resolve([]); }
  waiting = { first, resolve, timer: setTimeout(() => { waiting = null; reject(new Error('no answer from the keyboard')); }, 1000) };
  send(bytes);
});

const askBattery = () => { if (dev) try { send([3]); } catch { drop(); } };
setInterval(askBattery, 60000);

function onReport(d) {
  const now = performance.now();
  if (d[0] === 0x1c) L.bt = d[10]; // read the actual typing slot even if the Mac resumed before the keyboard noticed
  if (waiting && d[0] === waiting.first) { clearTimeout(waiting.timer); waiting.resolve([...d]); waiting = null; return; }
  if (![0x13, 0x14, 0x16, 0x17, 0x19, 0x1a, 0x1c].includes(d[0])) L.lastTyped = now; // any key activity keeps the lights awake
  if (d[0] === 0x10) { L.holding.fn1 = !!(d[1] & 2); L.holding.fn2 = !!(d[1] & 4); }
  else if (d[0] === 0x11 && d[1] === 1) { // battery on FN2 + 8: show it, or hide it again on a second press
    L.events = L.events.filter((e) => e.id !== 'battery');
    if (d[2] !== 255) { L.battery = stats.battery = d[2]; apply(L, { t: 'event', id: 'battery', value: d[2] }, now); }
  }
  else if (d[0] === 0x11 && d[1] === 2) { L.bt = d[2]; apply(L, { t: 'event', id: 'bt', i: byCode(d[2] ? 'Digit' + d[2] : 'Escape') }, now); }
  else if (d[0] === 0x11 && d[1] === 3) lightKey(d[2]);
  else if (d[0] === 0x12) onKey(KEYS[d[1]], !!d[2], !!d[3], d[4], now);
  else if (d[0] === 0x13) { clearTimeout(capsGuess); L.caps = capsReal = !!d[1]; }
  else if (d[0] === 0x14) { L.bt = d[1]; stats.joins++; heldMods.clear(); askBattery(); } // the keyboard (re)joined
  else if (d[0] === 0x15) { onFnKey(d[1], !!d[2]); if (d[2]) mark(d[1]); }
  else if (d[0] === 0x16) { if (d[1] !== 255) L.battery = stats.battery = d[1]; } // the answer to askBattery
  else if (d[0] === 0x17) joined(d);
  else if (d[0] === 0x19 || d[0] === 0x1a) checkAnswer(d);
  render(); // react now, not on the next tick
}

// ---------- connection ----------
let sent = [], lastFull = 0;
function drop() {
  try { dev?.close(); } catch { /* already gone */ }
  dev = null;
  sent = [];
  heldMods.clear();
  for (const id in L.holding) if (id !== 'claude') L.holding[id] = false;
  lastClaude = performance.now(); // the keyboard had both from us until this moment
}
let detachedUntil = 0;
// Let go of the keyboard for a while, as if the cable was out (for checks: firmware/test/link.mjs).
export const detach = (ms) => { drop(); detachedUntil = performance.now() + ms; };
let looking = false;
// Looking for the keyboard on USB. Not HID.devices(): that one blocks everything for tens of milliseconds, every time,
// and with the cable out it runs every 1.5 seconds (the picture on the page hitched).
async function connect() {
  if (dev || looking || performance.now() < detachedUntil) return;
  looking = true;
  try {
    const found = (await HID.devicesAsync()).find((d) => d.vendorId === 0xac20 && d.usagePage === 0xff60);
    if (found && !dev && performance.now() >= detachedUntil) {
      dev = new HID.HID(found.path);
      dev.on('data', onReport);
      dev.on('error', drop);
      send([0x0c]);
      setTimeout(askBattery, 600); // the first frames have to land before the keyboard will answer
    }
  } catch { dev = null; }
  looking = false;
}
setInterval(connect, 1500);
connect();

export const status = () => ({ connected: !!dev, bluetooth: courier(), fn: (L.holding.fn1 ? 1 : 0) | (L.holding.fn2 ? 2 : 0), rev, assistant: currentAssistant(), bothAssistants: L.bothAssistants, assistantColor: L.assistantColor, claude: sessions.size, lightsOn, ...stats });

// ---------- frames ----------
// Pages that mirror the keyboard. Each gets every frame as { c: 61 colors as one hex string, p: pressed keys }.
const watchers = new Set();
let lastMirror = '';
export function watch(fn) {
  watchers.add(fn);
  if (lastMirror) fn(lastMirror);
  render();
  return () => watchers.delete(fn);
}

// One color for the real LED: [r, g, b] in steps of 4, because the light chip has 64 brightness levels.
function fit(hex, bright) {
  const v = parseInt(hex.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255].map((x) => Math.min(252, Math.round((x * bright) / 4) * 4));
}
const hex2 = (v) => v.toString(16).padStart(2, '0');

// Draw the current moment, send what changed to the keyboard, and the same frame to the page.
// The keyboard shows it when it gets the [2] message, all rows together, so a wipe moves as one band.
function render() {
  const usbLighting = !!dev && !courier();
  if (!usbLighting) lastFull = -Infinity;
  if (!usbLighting && !watchers.size) return;
  const now = performance.now(), bright = LEVELS[setup.brightness ?? LEVELS.length - 1];
  const colors = frame(setup, now, L, L.bothAssistants && (L.kbSplit || !courier())).map((c) => fit(c, bright));
  if (watchers.size) {
    const msg = JSON.stringify({ c: colors.map((c) => c.map(hex2).join('')).join(''), p: pressedNow(now) });
    if (msg !== lastMirror) { lastMirror = msg; for (const w of watchers) w(msg); }
  }
  if (!usbLighting || now < pausedUntil) return;
  const full = now - lastFull > 500; // also tells the keyboard the Mac is still there
  if (full) lastFull = now;
  let changed = false;
  try {
    for (let off = 0; off < colors.length; off += 9) {
      const msg = [1, off, Math.min(9, colors.length - off), ...colors.slice(off, off + 9).flat()];
      if (sent[off] === msg.join() && !full) continue;
      sent[off] = msg.join();
      send(msg);
      changed = true;
    }
    if (changed) { const t = Math.floor(now) >>> 0; send([2, t & 255, (t >>> 8) & 255, (t >>> 16) & 255, t >>> 24, 1, L.holding.claude ? workState() : 0]); } // with our clock, so the keyboard can carry on from this moment
  } catch { drop(); }
}

let last = performance.now();
setInterval(() => {
  const now = performance.now(), gap = now - last;
  if (gap > stats.worstGapMs) stats.worstGapMs = Math.round(gap);
  stats.ticks++;
  if (gap > 40) stats.late40++;
  if (gap > 50) stats.late50++;
  if (gap > 1000) stats.stalls++;
  if (!dev && !courier()) L.lastTyped = now; // keep the disconnected preview awake whether it is open or closed
  step(L, now, gap);
  last = now;
  render();
}, 33);
