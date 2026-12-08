// Hammers the keyboard's light engine with extreme settings, clocks near the 49-day wrap and 20 minutes of random
// key presses, under the compiler's memory and overflow checkers. It passes when nothing trips.
// Run after firmware/test/run.mjs (which builds the test program).
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { BACKGROUNDS, PRESSES, EVENT_MS, THEMES, DEFAULT, normalize } from '../../studio/effects.js';
import { encodeSetup } from '../../studio/onboard.js';

const bin = tmpdir() + '/annepro2-lights-host', hex = (s) => 'setup ' + encodeSetup(normalize(s)).map((b) => b.toString(16).padStart(2, '0')).join('');
const base = normalize(DEFAULT), cmds = [], events = Object.keys(EVENT_MS);
let seed = 12345;
const rand = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };

// 1. every background at the ends of every slider, with every key-press effect and event running, at awkward clocks
for (const b of BACKGROUNDS) for (const amount of [0, 1]) for (const speed of [0.2, 3]) for (const level of [0.2, 1]) {
  const colors = [THEMES[rand(THEMES.length)].colors, 'rainbow', ['#FFFFFF']][rand(3)];
  cmds.push(hex({ ...base, brightness: rand(5), bg: { effect: b.id, colors, amount, speed, level }, press: { effect: PRESSES[rand(PRESSES.length - 1)].id, colors, speed: [0.3, 1, 2.5][rand(3)] } }), 'reset');
  for (const t0 of [0, 1, 4294960000]) {
    for (let n = 0; n < 12; n++) cmds.push(`press ${rand(61)} ${t0 + rand(900)} ${rand(60000)} ${[255, rand(61)][rand(2)]} 255`);
    for (let n = 0; n < 8; n++) cmds.push(`event ${1 + rand(events.length - 1)} ${rand(61)} ${rand(4)} ${t0 + rand(900)} ${rand(999)} ${rand(65536)}`);
    for (let j = 0; j < 6; j++) cmds.push(`hold ${j} ${rand(1025)}`);
    cmds.push(`set speed ${rand(1025)}`, `set blaze ${rand(1025)}`, `set pick ${rand(1025)}`, `set idle ${rand(600)}`, `set caps ${rand(2)}`, `set bt ${rand(5)}`);
    for (const dt of [0, 50, 333, 1000, 2999, 7000]) cmds.push(`frame ${(t0 + 900 + dt) % 4294967296}`);
    cmds.push('reset');
  }
}
// 2. twenty minutes of random use: typing, held keys, the FN2 light keys, battery, Bluetooth, long silences
cmds.push(hex(base), 'reset');
let now = 500, layers = 0;
while (now < 20 * 60 * 1000) {
  const quiet = rand(100) < 3 ? rand(120000) : rand(100) < 30 ? rand(4000) : rand(120);
  for (const end = now + quiet; now < end; now += 33) cmds.push('tick ' + now);
  const r = rand(100), led = rand(61);
  if (r < 70) cmds.push(`key ${led} 1 ${rand(4) ? 0 : 1} ${layers ? (layers & 4 ? 2 : 1) : 0} ${now}`, `key ${led} 0 0 0 ${now + 20}`);
  else if (r < 78) { const fn = 58 + rand(2), down = rand(2); cmds.push(`fnkey ${fn} ${down} ${now}`); layers = down ? (fn === 58 ? 2 : 4) : 0; cmds.push('layers ' + layers); }
  else if (r < 90) cmds.push(`lightkey ${1 + rand(6)} ${now}`);
  else if (r < 94) cmds.push(`battery ${[255, rand(101)][rand(2)]} ${now}`);
  else if (r < 97) cmds.push(`bt ${rand(5)} ${now}`);
  else cmds.push(`caps ${rand(2)}`);
}
const run = spawnSync(bin, { input: cmds.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 30 });
const frames = run.stdout.trim().split('\n').length, lit = run.stdout.split('\n').filter((l) => /[1-9a-f]/.test(l)).length;
if (run.status !== 0) { console.error(run.stderr.slice(0, 2500)); console.log('FAILED after', frames, 'frames'); process.exit(1); }
console.log(`ok: ${frames} frames drawn (${lit} with light in them), nothing tripped`);
