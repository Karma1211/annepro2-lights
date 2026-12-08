// Checks that the keyboard keeps your setup through a restart with the Mac silent (how it lives on Bluetooth).
// The light server must be stopped first, or it sends the setup again the moment the keyboard is back:
//   launchctl bootout gui/$(id -u)/local.annepro2.lights
//   node firmware/test/restart.mjs boot <setup.json>   puts the keyboard in flash mode (then run ./flash.sh, which restarts it)
//   node firmware/test/restart.mjs read <setup.json>   asks the restarted keyboard for its own picture and says whose setup it is
//   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.annepro2.lights.plist
import { readFileSync } from 'node:fs';
import HID from 'node-hid';
import { KEYS } from '../../studio/layout.js';
import { DEFAULT, normalize, background } from '../../studio/effects.js';

const [mode, file] = process.argv.slice(2);
const found = HID.devices().find((d) => d.vendorId === 0xac20 && d.usagePage === 0xff60);
if (!found) { console.log('The keyboard is not plugged in.'); process.exit(1); }
const dev = new HID.HID(found.path);
const send = (bytes) => { const buf = new Array(33).fill(0); bytes.forEach((b, n) => { buf[n + 1] = b; }); dev.write(buf); };
if (mode === 'boot') { send([0x7f, 0x42, 0x4f, 0x4f, 0x54]); console.log('Keyboard sent to flash mode.'); process.exit(0); }

const LEVELS = [0.4, 0.55, 0.7, 0.85, 1], clock = 5000;
const fit = (hex, bright) => { const v = parseInt(hex.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255].map((x) => Math.min(252, Math.round((x * bright) / 4) * 4)); };
const mine = normalize(JSON.parse(readFileSync(file, 'utf8'))), fresh = normalize(DEFAULT);
const colors = [];
const done = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no answer from the keyboard')), 3000);
  dev.on('data', (d) => {
    if (d[0] !== 0x1a) return;
    for (let j = 0; j < d[2]; j++) colors[d[1] + j] = [d[3 + j * 3], d[4 + j * 3], d[5 + j * 3]];
    if (colors.filter(Boolean).length === KEYS.length) { clearTimeout(timer); resolve(); }
  });
});
send([6, clock & 255, (clock >>> 8) & 255, 0, 0, 1]);
await done;
const off = (s) => { const want = background(s.bg, clock).map((c) => fit(c, LEVELS[s.brightness ?? 4])); let sum = 0; colors.forEach((c, i) => c.forEach((v, ch) => { sum += Math.abs(v - want[i][ch]); })); return sum / (KEYS.length * 3); };
const a = off(mine), b = off(fresh);
console.log(`Keyboard's own picture after the restart: ${a.toFixed(2)} of 255 away from your setup (${mine.bg.effect}), ${b.toFixed(2)} away from the factory one (${fresh.bg.effect}).`);
console.log(a < 1.5 && b > 5 ? 'It kept your setup.' : 'IT DID NOT KEEP YOUR SETUP.');
dev.removeAllListeners('data');
dev.close(); // or the read thread keeps the program from ending
process.exit(a < 1.5 && b > 5 ? 0 : 1);
