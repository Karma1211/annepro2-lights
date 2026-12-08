// Checks that the page keeps up with the keyboard while it runs on Bluetooth: keys typed over Bluetooth reach the
// page, a change on the page reaches the keyboard, and a quiet-time light show is sent to the keyboard by the Mac.
// The light server lets go of the cable for the test, so everything goes over Bluetooth, and the keyboard is asked
// over the cable what it got. Needs: cable in, light server running, a courier running (any Claude prompt starts one).
// It taps Caps Lock twice (back where it was), presses FN1, FN2, FN1 + P and FN2 + 7 through the test rig, and
// switches typing to Bluetooth device 1. Takes about a minute and a half.
// Run: node firmware/test/bt.mjs
import HID from 'node-hid';
import { BACKGROUNDS } from '../../studio/effects.js';

const api = 'http://localhost:4321/api/', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => (await fetch(api + p)).json();
const raw = (hex) => fetch(api + 'raw?send=' + hex, { method: 'POST', headers: { 'x-raw': 'yes' } });
let fail = 0;
const expect = (what, yes) => { console.log((yes ? 'ok   ' : 'FAIL ') + what); if (!yes) fail++; };

// FN2 + 1: type over Bluetooth device 1 (it reconnects by itself). Skipped when it already does: pressing it again
// drops the Bluetooth connection and makes a new one.
const where = await (await fetch(api + 'raw?send=0c&answer=1c', { method: 'POST', headers: { 'x-raw': 'yes' } })).json();
if (where[10] !== 1 || process.argv.includes('--reconnect')) {
  await raw('0e3b01'); await wait(350); await raw('0e0101'); await wait(60); await raw('0e0100'); await wait(200); await raw('0e3b00');
  await wait(where[10] === 1 ? 15000 : 5000); // a connection that is dropped and remade takes longer than a first one
}
await fetch(api + 'onboard?detach=120000');
await wait(2500);
const found = HID.devices().find((d) => d.vendorId === 0xac20 && d.usagePage === 0xff60);
if (!found) { console.log('The keyboard is not plugged in.'); process.exit(1); }
const dev = new HID.HID(found.path);
let got = null;
dev.on('data', (d) => { got?.(d); });
const send = (bytes) => { const buf = new Array(33).fill(0); bytes.forEach((b, n) => { buf[n + 1] = b; }); dev.write(buf); };
const ask = (bytes, first) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no answer from the keyboard')), 2000);
  got = (d) => { if (d[0] === first) { clearTimeout(timer); resolve([...d]); } };
  send(bytes);
});
const kb = async () => { const d = await ask([0x0c], 0x1c); return { ok: d[4], bad: d[5], claude: d[6], bg: d[8], device: d[10] }; };
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(500)) if (await test()) return true; return false; };
try {
  expect('the courier has the keyboard on Bluetooth', await until(async () => (await get('keyboard')).bluetooth, 15000));
  const before = await kb(), keys = (await get('keyboard')).keyReports;
  expect(`typing goes over Bluetooth (device ${before.device})`, before.device === 1);

  for (let n = 0; n < 2; n++) { send([0x0e, 28, 1]); await wait(60); send([0x0e, 28, 0]); await wait(1500); } // Caps Lock, twice
  const seen = (await get('keyboard')).keyReports - keys;
  expect(`keys pressed on the keyboard reached the page over Bluetooth (${seen} of 2)`, seen === 2);

  // FN1 and FN2: macOS cannot see them, the keyboard says so itself in the spare byte of its reports
  const hold = async (led, want) => {
    send([0x0e, led, 1]);
    const shown = await until(async () => (await get('keyboard')).fn === want, 2500);
    send([0x0e, led, 0]);
    return shown && (await until(async () => (await get('keyboard')).fn === 0, 2500));
  };
  expect('holding FN1 shows on the page, and letting go', await hold(58, 1));
  expect('holding FN2 shows on the page, and letting go', await hold(59, 2));
  const k2 = (await get('keyboard')).keyReports;
  send([0x0e, 58, 1]); await wait(400); send([0x0e, 24, 1]); await wait(60); send([0x0e, 24, 0]); await wait(300); send([0x0e, 58, 0]); await wait(800); // FN1 + P (Print Screen: does nothing on a Mac)
  expect('a key pressed while FN1 is held shows on the page at that key', (await get('keyboard')).keyReports - k2 === 1);

  const mine = await get('setup'), other = mine.bg.effect === 'stars' ? 'lava' : 'stars';
  send([0x0e, 59, 1]); await wait(400); send([0x0e, 7, 1]); await wait(60); send([0x0e, 7, 0]); await wait(300); send([0x0e, 59, 0]); // FN2 + 7: next background
  const stepped = await until(async () => (await kb()).bg !== before.bg, 3000);
  await wait(1500);
  const pageNow = (await get('setup')).bg.effect, pageBg = BACKGROUNDS.findIndex((b) => b.id === pageNow), kbBg = (await kb()).bg;
  expect(`FN2 + 7 on the keyboard: the page follows to the same background (keyboard ${BACKGROUNDS[kbBg]?.name}, page ${BACKGROUNDS[pageBg]?.name})`, stepped && pageBg === kbBg);
  await fetch(api + 'setup', { method: 'PUT', body: JSON.stringify(mine) });
  await until(async () => (await kb()).bg === before.bg, 8000);
  await fetch(api + 'setup', { method: 'PUT', body: JSON.stringify({ ...mine, bg: { ...mine.bg, effect: other } }) });
  const changed = await until(async () => (await kb()).bg !== before.bg, 8000);
  await fetch(api + 'setup', { method: 'PUT', body: JSON.stringify(mine) });
  const back = await until(async () => (await kb()).bg === before.bg, 8000);
  expect('a background picked on the page reached the keyboard over Bluetooth, and back', changed && back);

  const mid = await kb();
  const show = await until(async () => (await kb()).ok > mid.ok, 40000); // 24 seconds after the last key the Mac sends a show
  expect('the Mac sent a quiet-time light show to the keyboard', show);
  const end = await kb();
  expect(`no message was misunderstood (${end.ok - before.ok} understood, ${end.bad - before.bad} not)`, end.bad === before.bad);
} finally {
  dev.removeAllListeners('data');
  dev.close();
  await fetch(api + 'onboard?detach=0');
}
console.log(fail ? 'PROBLEMS FOUND' : 'All good.');
process.exit(fail ? 1 : 0);
