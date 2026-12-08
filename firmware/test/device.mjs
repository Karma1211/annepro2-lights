// Checks the light engine on the real keyboard (plugged in, light server running, new firmware flashed):
//  1. every background: the keyboard draws it at a few clocks and the colors are compared with the page's code,
//  2. how long the keyboard needs for a frame, idle and with eight key-press effects running,
//  3. hand-over: the Mac stops sending colors for a few seconds and the keyboard has to carry on by itself,
//  4. a pulled cable (pretend): USB looks suspended for a few seconds and the keyboard has to carry on as well.
// It switches backgrounds on the keyboard for a few seconds and puts your setup back at the end.
// Run: node firmware/test/device.mjs
import { BACKGROUNDS } from '../../studio/effects.js';

const api = 'http://localhost:4321/api/', get = async (p) => (await fetch(api + p)).json(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (setup) => fetch(api + 'setup', { method: 'PUT', body: JSON.stringify(setup) });
const status = await get('keyboard');
if (!status.connected) { console.log('The keyboard is not plugged in.'); process.exit(1); }
const mine = await get('setup');
let bad = 0, slowest = 0;
try {
  for (const b of BACKGROUNDS) {
    await put({ ...mine, bg: { ...mine.bg, effect: b.id } });
    await wait(120);
    let worst = 0, mean = 0, ms = 0;
    for (const t of [1234, 60000 + Math.floor(Math.random() * 900000), 7200123]) { // not a round number: at speed 1.4 a ring of Rings restarts at exactly 7200000 and a 1 ms difference shows as 3 wrong keys
      const r = await get('onboard?t=' + t);
      if (r.error) throw new Error(r.error);
      worst = Math.max(worst, r.worst); mean = Math.max(mean, r.mean); ms = Math.max(ms, r.msPerFrame);
    }
    const ok = mean < 1.5;
    if (!ok) bad++;
    slowest = Math.max(slowest, ms);
    console.log(`${ok ? 'ok     ' : 'DIFFERS'} ${b.name.padEnd(15)} biggest difference ${String(worst).padStart(3)} of 255, average ${mean.toFixed(2)}, ${ms.toFixed(1)} ms a frame`);
  }
  await put({ ...mine, bg: { ...mine.bg, effect: 'galaxy' }, press: { ...mine.press, effect: 'splash' } });
  await wait(120);
  for (const led of [16, 20, 30, 33, 36, 45, 48, 24]) await get('onboard?key=' + led);
  const busy = await get('onboard?t=5000&plain=0');
  console.log(`A frame with eight key-press effects running: ${busy.msPerFrame.toFixed(1)} ms (a frame is due every 33 ms)`);
} finally {
  await put(mine);
}
await wait(300);
const before = await get('keyboard');
await get('onboard?pause=5000');
await wait(6500);
const after = await get('keyboard');
const drawn = (after.ownFrames - before.ownFrames + 65536) % 65536, handed = after.joins > before.joins;
console.log(`Hand-over: the Mac stayed silent for 5 seconds, the keyboard drew ${drawn} frames by itself${handed ? ' and gave the lights back when the Mac returned' : ', but the Mac did not get the lights back'}.`);
// A pulled cable: the keyboard sees USB as suspended, the state that used to park it (no lights, no typing).
const b2 = await get('keyboard');
await get('onboard?unplug=6000');
await wait(9000);
const a2 = await get('keyboard');
const alone = (a2.ownFrames - b2.ownFrames + 65536) % 65536, back = a2.joins > b2.joins;
console.log(`Cable pulled (pretend: USB shown as suspended for 6 seconds, the Mac silent): the keyboard drew ${alone} frames by itself${back ? ' and the Mac took the lights back' : ', but the Mac did not get the lights back'}.`);
console.log(bad || !handed || drawn < 60 || alone < 150 || !back ? 'PROBLEMS FOUND' : `All good. Slowest background: ${slowest.toFixed(1)} ms a frame.`);
