// All the light effects. Calm on purpose: everything fades, nothing blinks or strobes.
// Plain ES module (no browser APIs): the page draws with it and the server runs it on the real keyboard.
import { KEYS, COUNT, OFF } from './layout.js';

// ---------- colors ----------
export const THEMES = [
  { id: 'galaxy', name: 'Galaxy', colors: ['#0030FF', '#5A00D6', '#B44DFF', '#FF2E9A'] },
  { id: 'ocean', name: 'Ocean', colors: ['#7FE9FF', '#00C8FF', '#0080FF', '#0030FF'] },
  { id: 'purple', name: 'Purple', colors: ['#E08CFF', '#B44DFF', '#8000FF', '#5A00D6'] },
  { id: 'forest', name: 'Forest', colors: ['#9DFF7A', '#3CFF6E', '#00E08A', '#00A84F'] },
  { id: 'fire', name: 'Fire', colors: ['#FFD000', '#FF6A00', '#FF0000'] },
  { id: 'rainbow', name: 'Rainbow', colors: 'rainbow' },
  { id: 'sunset', name: 'Sunset', colors: ['#FFD000', '#FF6A00', '#FF2E9A', '#8000FF'] },
  { id: 'ice', name: 'Ice', colors: ['#FFFFFF', '#BDF4FF', '#7FE9FF', '#00C8FF'] },
  { id: 'deepsea', name: 'Deep sea', colors: ['#00FFD5', '#00A3FF', '#0047FF', '#1B0099'] },
  { id: 'midnight', name: 'Midnight', colors: ['#1B3FFF', '#2A1A9E', '#5A00D6'] },
  { id: 'vaporwave', name: 'Vaporwave', colors: ['#FF71CE', '#01CDFE', '#05FFA1', '#B967FF'] },
  { id: 'cyberpunk', name: 'Cyberpunk', colors: ['#FCEE0A', '#00F0FF', '#FF003C'] },
  { id: 'neon', name: 'Neon', colors: ['#FF00C8', '#00FFF0', '#FFE600'] },
  { id: 'cotton', name: 'Cotton candy', colors: ['#FFB6E6', '#FF8CD9', '#B9A6FF', '#8FD3FF'] },
  { id: 'blossom', name: 'Cherry blossom', colors: ['#FFFFFF', '#FFC0DA', '#FF6FA8'] },
  { id: 'rosegold', name: 'Rose gold', colors: ['#FFD1B3', '#FF9E80', '#FF6F91'] },
  { id: 'gold', name: 'Gold', colors: ['#FFF3B0', '#FFD000', '#FF9F00'] },
  { id: 'lava', name: 'Lava', colors: ['#FF0000', '#FF3D00', '#FF6A00', '#FFB000'] },
  { id: 'bloodmoon', name: 'Blood moon', colors: ['#FF0000', '#B00020', '#5A0010'] },
  { id: 'mint', name: 'Mint', colors: ['#E0FFF4', '#7FFFD4', '#00E08A', '#00B3A4'] },
  { id: 'emerald', name: 'Emerald', colors: ['#00FF9C', '#00C46A', '#008F4C'] },
  { id: 'toxic', name: 'Toxic', colors: ['#CCFF00', '#7CFF00', '#00FF4C'] },
];
export const SINGLES = [
  '#7FE9FF', '#00C8FF', '#0080FF', '#0030FF',
  '#E08CFF', '#B44DFF', '#8000FF', '#5A00D6',
  '#9DFF7A', '#3CFF6E', '#00E08A', '#00A84F',
  '#FF0000', '#FF6A00', '#FFD000', '#FF2E9A', '#FFFFFF',
  '#000000', // black: the keys turn off
];

const toRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
export const dim = (h, b) => toHex(toRgb(h).map((v) => v * clamp(b)));
export const mix = (a, b, t) => { const x = toRgb(a), y = toRgb(b); t = clamp(t); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
export function hsv(hue, s = 1, v = 1) {
  const f = (n) => { const k = (n + hue / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return toHex([f(5), f(3), f(1)].map((x) => x * 255));
}
// An effect covers a key: the key shows the effect's own color, a little dimmer toward the effect's edge.
// It never blends hues with the background (orange over blue would turn peach), except in the last sliver of a fade.
const cover = (bg, color, strength) => (strength <= 0 ? bg : mix(bg, dim(color, 0.4 + 0.6 * clamp(strength)), smooth(0, 0.3, strength)));
// A repeatable random number 0..1 for a whole number n. Integer math only, so the keyboard's own copy of the
// effects (firmware/tamer/lights.c) gets exactly the same numbers.
export const rnd = (n) => {
  let x = Math.imul(n | 0, 0x9E3779B1) ^ 0x85EBCA6B;
  x = Math.imul(x ^ (x >>> 15), 0x2C1B3C6D);
  x = Math.imul(x ^ (x >>> 12), 0x297A2D39);
  x ^= x >>> 15;
  return (x >>> 16) / 65536;
};
const wrap = (u) => ((u % 1) + 1) % 1;

// A color from a set at position u (0..1). Rainbow is a hue sweep.
export function along(colors, u, loop = false) {
  if (colors === 'rainbow') return hsv(wrap(u) * 360);
  if (colors.length === 1) return colors[0];
  const stops = loop ? [...colors, colors[0]] : colors;
  const s = (stops.length - 1) * Math.min(0.9999, Math.max(0, loop ? wrap(u) : u)), i = Math.floor(s);
  return mix(stops[i], stops[i + 1], s - i);
}
// The color of one key press: each press takes the next color of the set, so a whole effect is one clean color.
const turnOf = (colors, n) => (colors === 'rainbow' ? hsv((n * 47) % 360) : colors[n % colors.length]);
// A color from a set picked at random per key (same key always gets the same one).
const pick = (colors, n) => (colors === 'rainbow' ? hsv(rnd(n * 3) * 360) : colors[Math.floor(rnd(n * 3) * colors.length)]);

// ---------- key geometry ----------
const dist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
const sameCol = (k, o) => k.x <= o.cx && o.cx < k.x + k.w; // k sits in o's column
const key = (label) => KEYS.find((k) => k.label === label);
const SPACE = KEYS.find((k) => k.code === 'Space');
const CAPS = KEYS.find((k) => k.code === 'CapsLock').i;
const NUMBER_ROW = '1 2 3 4 5 6 7 8 9 0'.split(' ').map((l) => key(l).i);
const PICKERS = new Set([5, 6, 8, 9].map((j) => NUMBER_ROW[j])); // 6, 7, 9, 0: next key-press effect, next background, next colors, lights on/off
const LETTERS = KEYS.filter((k) => /^[A-Z]$/.test(k.label)).map((k) => k.i);
const isEdge = (k) => k.y === 0 || k.y === 4 || k.x === 0 || k.x + k.w > 14.9;
const fade = (age, ms) => clamp(1 - age / ms);

// The outer keys as one lap, walking clockwise from Esc: each key's stretch of the lap, in key widths.
// Lights that run around the edge use this, so they move at one steady speed, sides and corners included.
// (Placing them by angle from the middle made them race and jump down the short sides.)
export const RING = (() => {
  const row = (y) => KEYS.filter((k) => k.y === y);
  const path = [...row(0), ...[1, 2, 3].map((y) => row(y).at(-1)), ...row(4).reverse(), ...[3, 2, 1].map((y) => row(y)[0])];
  const spans = [];
  let at = 0;
  // The space bar is a single light, so it takes 3 keys of the lap, not its full 6.25: a light never sits parked on it.
  for (const k of path) { const len = k.y === 0 || k.y === 4 ? Math.min(k.w, 3) : 1; spans[k.i] = [at, at + len]; at += len; }
  return { spans, length: at };
})();
// How bright key i is under lights running around the ring (0 if it is not an outer key).
// head: where a light's front is, in key widths along the lap. dir: 1 clockwise, -1 the other way.
// The light fades in over `lead` keys ahead of its front and fades out along its tail.
function ringLight(i, head, lights, tail, dir = 1, lead = 1) {
  const span = RING.spans[i];
  if (!span) return 0;
  const lap = RING.length / lights;
  let best = 0;
  const mid = (span[0] + span[1]) / 2;
  for (let x = mid - 0.5; x <= mid + 0.5; x += 0.25) { // every key is read over one key width around its middle, so wide keys stay lit no longer than the rest
    const behind = wrap((dir * (head - x)) / lap) * lap;
    best = Math.max(best, 1 - behind / tail, 1 - (lap - behind) / lead);
  }
  return clamp(best);
}
// A soft line moving outward: it fades in over half a key at the front and fades out behind it.
const front = (d, reach, tail) => (d <= reach ? clamp(1 - (reach - d) / tail) : clamp(1 - (d - reach) / 0.5));

// ---------- background, always running ----------
// Keys are either clearly lit or fully off: very dim LEDs flicker on the real keyboard.
// bg = { effect, colors, speed (1 = normal), amount (0..1, how much of the board is lit or how much
//        is going on, 0.5 = normal), level (brightness of the lit keys) }
export const BG_DEFAULTS = { speed: 1, amount: 0.5, level: 0.85 };
export const BACKGROUNDS = [
  { id: 'stars', name: 'Starry sky' },
  { id: 'galaxy', name: 'Galaxy' },
  { id: 'shooting', name: 'Shooting stars' },
  { id: 'lava', name: 'Lava lamp' },
  { id: 'nebula', name: 'Nebula' },
  { id: 'storm', name: 'Storm' },
  { id: 'pool', name: 'Pool' },
  { id: 'equalizer', name: 'Equalizer' },
  { id: 'spectrum', name: 'Spectrum' },
  { id: 'meter', name: 'Meter' },
  { id: 'wind', name: 'Wind' },
  { id: 'flame', name: 'Flame' },
  { id: 'mood', name: 'Mood' },
  { id: 'horizon', name: 'Horizon' },
  { id: 'outline', name: 'Outline' },
  { id: 'comet', name: 'Comet' },
  { id: 'fireflies', name: 'Fireflies' },
  { id: 'rain', name: 'Rain' },
  { id: 'rings', name: 'Rings' },
  { id: 'stripes', name: 'Stripes' },
  { id: 'edge', name: 'Edge chase' },
  { id: 'spotlight', name: 'Spotlight' },
  { id: 'solid', name: 'Solid' },
  { id: 'off', name: 'Off' },
];
// Calm on purpose: slow, mostly still, with real darkness. Nothing here races around the board.
export function background(bg, time) {
  const c = bg.colors, t = time * (bg.speed ?? BG_DEFAULTS.speed), amount = bg.amount ?? BG_DEFAULTS.amount;
  const lit = bg.level ?? BG_DEFAULTS.level;         // brightness of a lit key
  const peak = Math.min(1, lit * 1.2);               // for sparse effects, where single keys carry the look
  const am = (lo, mid, hi) => (amount < 0.5 ? lo + (mid - lo) * amount * 2 : mid + (hi - mid) * (amount - 0.5) * 2);
  return KEYS.map((k, i) => {
    switch (bg.effect) {
      case 'stars': { // dark sky, each key twinkles softly on its own slow timer. Amount: how many shine at once
        const v = Math.max(0, Math.sin(2 * Math.PI * (t / (5000 + rnd(i) * 7000) + rnd(i + 99))));
        return dim(pick(c, i), peak * v ** am(20, 8, 2));
      }
      case 'lava': { // the board glows; dark bubbles drift through and black out the keys they cross. Amount: how much stays lit
        let d = 0;
        for (let j = 0; j < 4; j++) {
          const bx = 7.5 + 7.5 * Math.sin(t / (3600 + j * 500) + j * 2.4), by = 2.5 + 2.4 * Math.sin(t / (2900 + j * 400) + j * 1.3);
          d += Math.exp(-((k.cx - bx) ** 2 + ((k.cy - by) * 1.4) ** 2) / am(11, 5, 1.6));
        }
        return dim(along(c, (k.cx / 15) * 0.5 + (k.cy / 5) * 0.2 + t / 30000, true), lit * (1 - smooth(0.3, 0.65, d)));
      }
      case 'comet': { // soft comets drifting around the board with fading tails. Amount: tail length, then a second comet
        let b = 0;
        const tail = Math.round(am(4, 10, 18));
        for (let n = 0; n < (amount > 0.75 ? 2 : 1); n++) for (let j = 0; j < tail; j++) {
          const tt = t - j * 110 + n * 5300, hx = 7.5 + 7.6 * Math.sin(tt / 3100), hy = 2 + 2.2 * Math.sin(tt / 1900);
          b = Math.max(b, clamp(1 - Math.hypot(k.cx - hx, k.cy - hy) / 1.1) * 0.8 ** j);
        }
        return dim(along(c, t / 9000, true), peak * b);
      }
      case 'galaxy': { // a starry sky with slow clouds of color drifting through it, dark in between. Amount: how many stars
        const u = 0.5 + 0.25 * Math.sin(k.cx * 0.45 + t / 5200) + 0.25 * Math.sin(k.cy * 0.9 - t / 7000);
        const cloud = smooth(0.1, 0.9, Math.sin(k.cx * 0.3 + k.cy * 0.7 + t / 4000) + Math.sin(k.cx * 0.21 - k.cy * 0.5 - t / 6100));
        const star = Math.max(0, Math.sin(2 * Math.PI * (t / (5000 + rnd(i) * 7000) + rnd(i + 99)))) ** am(22, 10, 3);
        return mix(dim(along(c, u + t / 40000, true), lit * 0.6 * cloud), dim(pick(c, i), peak), star);
      }
      case 'shooting': { // Starry sky, and every several seconds one shooting star glides across it. Amount: how often
        const v = Math.max(0, Math.sin(2 * Math.PI * (t / (5000 + rnd(i) * 7000) + rnd(i + 99))));
        const turn = am(14000, 8000, 3500), cyc = t / turn, n = Math.floor(cyc), p = ((cyc - n) * turn) / 1500; // a star takes about two seconds to cross
        let streak = 0;
        if (p < 1.5) { // soft at the head, soft at the sides, a five-key tail
          const dx = k.cx - (rnd(n * 3) * 9 - 2 + p * 9), dy = k.cy - (-1 + p * 5.5), back = -(dx * 0.85 + dy * 0.52), off = Math.abs(dx * 0.52 - dy * 0.85);
          streak = clamp(1 - off / 0.9) * (back < 0 ? clamp(1 + back / 1.2) : clamp(1 - back / 5));
        }
        return mix(dim(pick(c, i), peak * v ** 8), dim(along(c, 1), peak), streak);
      }
      case 'storm': { // slow clouds over a dark sky; now and then a soft glow of lightning swells among them and fades. Amount: how often
        const cloud = smooth(-0.3, 0.5, Math.sin(k.cx * 0.5 + t / 3300) + Math.sin(k.cy * 1.1 - t / 4700));
        const turn = am(13000, 7000, 3200), cyc = t / turn, n = Math.floor(cyc), age = (cyc - n) * turn;
        const swell = age < 320 ? smooth(0, 320, age) : Math.exp(-(age - 320) / 500); // up smoothly, down slowly: a glow, never a flash
        const glow = swell * Math.exp(-((k.cx - (1.5 + rnd(n * 7) * 12)) ** 2 + ((k.cy - rnd(n * 7 + 3) * 5) * 1.5) ** 2) / 9);
        return mix(dim(along(c, k.cx / 15 + t / 60000, true), lit * 0.55 * cloud), dim(along(c, 0), peak), glow);
      }
      case 'pool': { // sunlight on the bottom of a pool: a slow net of bright lines drifting over dark water. Amount: how much is lit
        const v = Math.sin(k.cx * 0.9 + t / 1900) + Math.sin(k.cy * 1.7 - t / 2600) + Math.sin((k.cx + k.cy) * 0.6 + t / 3300);
        return dim(along(c, (k.cx + k.cy * 2) / 25 + t / 50000, true), lit * smooth(am(0.45, 0.85, 1.6), am(0.1, 0.25, 0.6), Math.abs(v)));
      }
      case 'spectrum': { // Equalizer mirrored: bars grow up and down from the middle row. Amount: how tall they run
        const col = Math.floor(k.cx), h = am(0.5, 1.3, 2.1) + 1.2 * Math.sin(t / (900 + rnd(col) * 700) + rnd(col + 5) * 6);
        return dim(along(c, Math.abs(k.cy - 2.5) / 2.2), lit * smooth(0, 0.8, h + 0.4 - Math.abs(k.cy - 2.5)));
      }
      case 'meter': { // Equalizer on its side: each row is a bar that grows from the left and falls back. Amount: how far they reach
        const len = am(4, 8, 12) + 4 * Math.sin(t / (1400 + rnd(k.y) * 1000) + rnd(k.y + 5) * 6) + 0.8 * Math.sin(t / 900 + k.y);
        return dim(along(c, k.cx / 15), lit * smooth(0, 1.6, len - k.cx));
      }
      case 'wind': { // a field of grass: bars along the bottom lean and rise as gusts roll across. Amount: how tall the grass is
        const gust = Math.sin(k.cx * 0.55 - t / 950) * (0.6 + 0.4 * Math.sin(t / 5300)), h = am(1, 2.2, 3.6) + 1.3 * gust + 0.4 * Math.sin(rnd(Math.floor(k.cx)) * 6 + t / 2100);
        return dim(along(c, 1 - k.cy / 4.5), lit * smooth(0, 1, h - (4.5 - k.cy)));
      }
      case 'mood': return dim(along(c, t / 90000, true), lit); // the whole board in one color that drifts through your set over a minute and a half
      case 'horizon': { // lit along the bottom, fading to dark toward the top, still. Amount: how high the light reaches
        return dim(along(c, k.cx / 15 + t / 150000, true), lit * smooth(am(0.75, 0.45, 0.05), 1, k.cy / 4.5));
      }
      case 'outline': { // only the outer keys are lit, steady, with your colors slowly travelling around them
        return RING.spans[i] ? dim(along(c, RING.spans[i][0] / RING.length + t / 70000, true), lit) : OFF;
      }
      case 'fireflies': { // soft lights wandering slowly. Amount: how many
        let b = 0, col = OFF;
        for (let j = 0; j < Math.round(am(2, 6, 14)); j++) {
          const fx = 7.5 + 7 * Math.sin(t / (4200 + j * 700) + j * 2.3), fy = 2 + 2.2 * Math.sin(t / (3100 + j * 500) + j * 1.7);
          const v = Math.exp(-((k.cx - fx) ** 2 + (k.cy - fy) ** 2) / 0.7) * (0.55 + 0.45 * Math.sin(t / 1500 + j * 2));
          if (v > b) { b = v; col = pick(c, j + 1); }
        }
        return dim(col, peak * smooth(0.12, 0.6, b));
      }
      case 'rain': { // drops falling down the columns. Amount: how many columns rain, then longer drops
        const col = Math.floor(k.cx);
        if (rnd(col + 40) > am(0.3, 1, 1)) return OFF;
        const head = wrap(t / (2400 + rnd(col) * 1800) + rnd(col + 7)) * 7.5 - 1.5;
        return dim(pick(c, col), k.cy <= head ? peak * clamp(1 - (head - k.cy) / am(1.6, 1.6, 3.5)) : 0);
      }
      case 'rings': { // soft rings rolling out from the middle. Amount: how many
        const d = Math.hypot((k.cx - 7.5) * 0.6, k.cy - 2.5), n = amount < 0.34 ? 1 : amount < 0.67 ? 2 : 3;
        let b = 0;
        for (let j = 0; j < n; j++) b = Math.max(b, clamp(1 - Math.abs(d - wrap(t / 7000 + j / n) * 7) / 1.3));
        return dim(along(c, d / 6 - t / 20000, true), lit * smooth(0.2, 0.8, b));
      }
      case 'stripes': { // slanted bands of light sliding sideways, dark between them. Amount: how wide the bands are
        const u = wrap((k.cx + k.cy * 1.2) / 6 - t / 9000), mid = am(0.85, 0.5, 0.15);
        return dim(along(c, (k.cx + k.cy * 1.2) / 20 - t / 30000, true), lit * smooth(mid - 0.2, mid + 0.2, 1 - Math.abs(2 * u - 1)));
      }
      case 'edge': { // lights chasing each other around the outer keys. Amount: how many
        if (!isEdge(k)) return OFF;
        const n = amount < 0.34 ? 1 : amount < 0.67 ? 2 : 3;
        return dim(along(c, RING.spans[i][0] / RING.length - t / 16000, true), peak * smooth(0, 0.6, ringLight(i, (t / 8000) * RING.length, n, (RING.length / n) * 0.65)));
      }
      case 'equalizer': { // columns rising and falling like a slow music meter. Amount: how tall they run
        const col = Math.floor(k.cx), h = am(1, 2.5, 4) + 2.3 * Math.sin(t / (900 + rnd(col) * 700) + rnd(col + 5) * 6);
        return dim(along(c, 1 - k.cy / 4.5), lit * smooth(0, 1, h - (4.5 - k.cy)));
      }
      case 'spotlight': { // one pool of light wandering over a dark board. Amount: how big it is
        const d = Math.hypot(k.cx - (7.5 + 6 * Math.sin(t / 4300)), (k.cy - (2.5 + 1.8 * Math.sin(t / 3100))) * 1.3);
        return dim(along(c, t / 20000, true), peak * smooth(am(2.2, 4, 7.5), 1, d));
      }
      case 'nebula': { // clouds of color. Amount: how bright the darker patches stay
        const u = 0.5 + 0.25 * Math.sin(k.cx * 0.45 + t / 3800) + 0.25 * Math.sin(k.cy * 0.9 - t / 5100);
        const low = am(0, 0.4, 0.8);
        return dim(along(c, u + t / 30000, true), lit * (low + (1 - low) * (0.5 + 0.5 * Math.sin(k.cx * 0.3 + k.cy * 0.7 + t / 2900))));
      }
      case 'flame': { // a low, steady fire along the bottom; now and then a tongue of flame rises toward the top and sinks back. Amount: how high the fire sits
        let h = am(0.8, 1.6, 2.6) + 0.3 * Math.sin(t / 1700 + rnd(Math.floor(k.cx)) * 6); // a gentle waver, column by column
        for (let j = 0; j < 2; j++) { // two independent tongues, a few seconds apart
          const cyc = t / (5200 + j * 2300) + j * 0.45, n = Math.floor(cyc), fr = (cyc - n) / 0.4; // each takes about two seconds to rise and fall
          if (fr < 1) h += 3 * Math.sin(Math.PI * fr) ** 1.5 * Math.exp(-(((k.cx - (1 + rnd(n * 11 + j) * 13)) / 1.5) ** 2));
        }
        return dim(along(c, (4.5 - k.cy) / 4.5), peak * smooth(-0.4, 0.8, h - (4.5 - k.cy)));
      }
      case 'solid': return dim(along(c, k.cx / 15), lit);
      default: return OFF;
    }
  });
}

// ---------- when a key is pressed ----------
export const PRESSES = [
  { id: 'poptang', name: 'Pop Tang' },
  { id: 'shockwave', name: 'Shockwave' },
  { id: 'trace', name: 'Trace' },
  { id: 'vortex', name: 'Vortex' },
  { id: 'implode', name: 'Implode' },
  { id: 'bounce', name: 'Bounce' },
  { id: 'jump', name: 'Jump' },
  { id: 'ink', name: 'Ink' },
  { id: 'x', name: 'X' },
  { id: 'ripple', name: 'Ripple' },
  { id: 'cross', name: 'Cross' },
  { id: 'row', name: 'Row' },
  { id: 'column', name: 'Column' },
  { id: 'splash', name: 'Splash' },
  { id: 'raindrop', name: 'Raindrop' },
  { id: 'starfall', name: 'Star fall' },
  { id: 'firework', name: 'Firework' },
  { id: 'sparkle', name: 'Sparkle' },
  { id: 'glow', name: 'Glow' },
  { id: 'afterglow', name: 'Afterglow' },
  { id: 'halo', name: 'Halo' },
  { id: 'none', name: 'Nothing' },
];
export const PRESS_MS = {
  poptang: 1100, ripple: 1200, cross: 1100, row: 1000, column: 1000, splash: 1400, raindrop: 1000, starfall: 1100,
  firework: 1300, sparkle: 1100, glow: 1400, afterglow: 3000, halo: 1000, none: 0,
  shockwave: 1000, trace: 900, vortex: 900, implode: 850, bounce: 1200, jump: 800, ink: 1100, x: 900,
};
// Lines that travel out of the pressed key: across its row, up (and down) its column.
function lines(k, o, age, across, up, down) {
  const f = fade(age, 1000);
  if (k.i === o.i) return f;
  if (across && k.y === o.y) return front(Math.abs(k.cx - o.cx), age / 42, 14) * f;
  if (sameCol(k, o) && ((up && k.cy < o.cy) || (down && k.cy > o.cy))) return front(Math.abs(k.cy - o.cy), age / 95, 5) * f;
  return 0;
}
// Returns how strongly the effect lights key k (0..1). Below zero means: darken the key by that much.
// p is the press itself: p.from is the key pressed just before it.
function pressLight(effect, o, k, age, seed, p) {
  const life = fade(age, PRESS_MS[effect]);
  switch (effect) {
    case 'shockwave': { // a fast ring, and the board goes dark behind it before its colors return
      const d = dist(k, o), r = age / 65, ring = clamp(1 - Math.abs(d - r) / 0.8);
      return ring > 0 ? ring * life : d < r ? -0.85 * clamp(1 - (r - d) / 3.5) * life : 0;
    }
    case 'trace': { // a line of light drawn from the last key you pressed to this one
      const from = KEYS[p.from ?? o.i];
      if (from.i === o.i) return k.i === o.i ? life : 0;
      const vx = o.cx - from.cx, vy = o.cy - from.cy, u = clamp(((k.cx - from.cx) * vx + (k.cy - from.cy) * vy) / (vx * vx + vy * vy));
      return Math.hypot(k.cx - (from.cx + u * vx), k.cy - (from.cy + u * vy)) < 0.62 && u <= age / 140 ? life * (0.5 + 0.5 * u) : 0;
    }
    case 'vortex': { // two arms spin around the key, reaching further as they turn
      const d = dist(k, o);
      if (k.i === o.i) return life;
      return d < 1.2 + age / 180 && Math.cos(2 * (Math.atan2(k.cy - o.cy, k.cx - o.cx) - age / 110)) > 0.55 ? life : 0;
    }
    case 'implode': { // a ring closes in on the key from far out, then the key pops
      const d = dist(k, o), r = 4.8 - age / 70;
      if (r > 0) return clamp(1 - Math.abs(d - r) / 0.8);
      return d < 1.3 ? fade(age - 336, 500) * (k.i === o.i ? 1 : 0.6) : 0;
    }
    case 'bounce': { // two lights shoot along the row, bounce off the ends of the keyboard and come back
      if (k.y !== o.y) return 0;
      const s = age / 28, left = Math.abs(o.cx - s), right = 15 - Math.abs(15 - (o.cx + s));
      return Math.max(clamp(1 - Math.abs(k.cx - left) / 0.9), clamp(1 - Math.abs(k.cx - right) / 0.9)) * life;
    }
    case 'jump': { // the columns around the key jump up like a music meter, tallest at the key
      const env = age < 130 ? age / 130 : fade(age - 130, 650), h = 5.2 * Math.exp(-(((k.cx - o.cx) / 1.8) ** 2)) * env;
      return 4.5 - k.cy < h - 0.2 ? Math.min(1, 0.45 + env) : 0;
    }
    case 'ink': { // a blot spreads out from the key with a ragged edge, then fades
      return dist(k, o) <= 3 * Math.sqrt(Math.min(1, age / 350)) * (0.75 + 0.5 * rnd(k.i + seed)) ? life ** 0.7 : 0;
    }
    case 'x': { // both diagonals shoot out from the key
      const dx = Math.abs(k.cx - o.cx), dy = Math.abs(k.cy - o.cy);
      if (k.i === o.i) return life;
      return Math.abs(dx - dy * 1.15) < 0.55 && dy <= age / 70 ? life : 0;
    }
    case 'poptang': return lines(k, o, age, true, true, false);
    case 'cross': return lines(k, o, age, true, true, true);
    case 'row': return lines(k, o, age, true, false, false);
    case 'column': return lines(k, o, age, false, true, true);
    case 'ripple': return clamp(1 - Math.abs(dist(k, o) - age / 100)) * life;
    case 'splash': {
      let b = 0;
      for (const d of [0, 160, 320]) if (age > d) b = Math.max(b, clamp(1 - Math.abs(dist(k, o) - (age - d) / 120) / 0.8) * fade(age - d, 1000));
      return b;
    }
    case 'raindrop': { // a drop falls to the key, then a small ring
      if (age < 300) return sameCol(k, o) && k.cy <= o.cy ? clamp(1 - Math.abs(k.cy - (-0.5 + (o.cy + 0.5) * age / 300)) / 0.8) : 0;
      return k.i === o.i ? fade(age - 300, 500) : clamp(1 - Math.abs(dist(k, o) - (age - 300) / 220) / 0.8) * fade(age - 300, 700);
    }
    case 'starfall': {
      if (!sameCol(k, o) || k.cy < o.cy) return 0;
      const head = o.cy + age / 160;
      return k.cy <= head + 0.3 ? clamp(1 - (head - k.cy) / 1.8) * life : 0;
    }
    case 'firework': { // bursts right at the key: sparks fly out along 8 spokes and slow down as they fade
      const d = dist(k, o);
      if (k.i === o.i) return fade(age, 350);
      const reach = 3.6 * (1 - Math.exp(-age / 260)), spoke = Math.cos(4 * Math.atan2(k.cy - o.cy, (k.cx - o.cx) * 0.8) + rnd(seed) * 2 * Math.PI) ** 2; // each burst is turned a random amount
      return d <= reach + 0.5 && spoke > 0.35 ? clamp(1 - (reach - d) / 1.6) * life : 0;
    }
    case 'sparkle': { // a few keys around it twinkle one after another
      const d = dist(k, o);
      if (d > 3.2 || rnd(k.i * 7 + seed) > 0.4) return k.i === o.i ? life : 0;
      const start = rnd(k.i + seed) * 500;
      return age > start ? Math.sin(Math.PI * clamp((age - start) / 500)) : 0;
    }
    // Your finger covers the key you press, so these three also light the keys around it.
    case 'glow': { const d = dist(k, o); return d < 2.1 ? life ** 1.5 * (1 - d / 2.6) : 0; }
    case 'afterglow': { const d = dist(k, o); return k.i === o.i ? life : d < 1.7 ? 0.45 * life ** 2 : 0; }
    case 'halo': { const d = dist(k, o); return clamp(1 - Math.abs(d - (0.9 + 2 * (age / PRESS_MS.halo))) / 0.8) * life; }
    default: return 0;
  }
}

// ---------- special keys ----------
const byLabel = (l) => KEYS.filter((k) => l.split(' ').includes(k.label)).map((k) => k.i);
const NAV = { color: '#0080FF', label: 'Home, End, Page, Insert, Delete', keys: byLabel("P [ ] ; ' . /") };
export const FN_MAPS = {
  fn1: [
    { color: '#FFD000', label: 'F1 to F12', keys: byLabel('1 2 3 4 5 6 7 8 9 0 - =') },
    { color: '#00C8FF', label: 'Arrows', keys: byLabel('W A S D') },
    { color: '#3CFF6E', label: 'Volume', keys: byLabel('Z X C') },
    NAV,
    { color: '#FF2E9A', label: 'Delete', keys: byLabel('Backspace') },
  ],
  fn2: [
    { color: '#0080FF', label: 'Bluetooth 1 to 4 (white = the one in use)', keys: byLabel('1 2 3 4') },
    { color: '#FF3A00', label: 'Assistant light on / off (its color = on, white = off)', keys: byLabel('5') },
    { color: '#FF6A00', label: 'Next key-press effect', keys: byLabel('6') },
    { color: '#00E08A', label: 'Next background', keys: byLabel('7') },
    { color: '#3CFF6E', label: 'Battery', keys: byLabel('8') },
    { color: '#FF2E9A', label: 'Next colors (cycles through the rainbow)', keys: byLabel('9') },
    { color: '#FF0000', label: 'Lights on / off', keys: byLabel('0') },
    { color: '#555555', label: 'Dimmer', keys: byLabel('-') },
    { color: '#FFFFFF', label: 'Brighter', keys: byLabel('=') },
    { color: '#7FE9FF', label: 'Arrows', keys: byLabel('W A S D') },
    NAV,
  ],
};

// kind: event (plays once), hold (while held), status (stays while true). speed: its animation can run slow, normal or fast.
export const SPECIALS = [
  { group: 'Keys', id: 'backspace', name: 'Backspace', does: 'A band 2 keys wide, top to bottom, wipes from Backspace all the way left', kind: 'event', speed: true, color: '#FF2E9A' },
  { group: 'Keys', id: 'enter', name: 'Enter', does: 'The same full-height band, wiping the other way, toward Enter', kind: 'event', speed: true, color: '#3CFF6E' },
  { group: 'Keys', id: 'space', name: 'Space', does: 'A soft ripple rolls out of the space bar, in your Key press colors', kind: 'event', speed: true },
  { group: 'Keys', id: 'esc', name: 'Esc', does: 'The lights dip to dark and fade back', kind: 'event', speed: true },
  { group: 'Keys', id: 'tab', name: 'Tab', does: 'A light slides along the Tab row', kind: 'event', speed: true, color: '#B44DFF' },
  { group: 'Keys', id: 'numbers', name: 'Number keys', does: 'The column under the number lights up, top to bottom', kind: 'event', speed: true, color: '#00C8FF' },
  { group: 'Keys', id: 'arrows', name: 'Arrow keys', does: 'An arrow made of lit keys flies across the board the way you pressed', kind: 'event', speed: true, color: '#FFFFFF' },
  { group: 'Shortcuts', id: 'copy', name: 'Cmd + C', does: 'A ring spreads out of C', kind: 'event', speed: true, color: '#00C8FF' },
  { group: 'Shortcuts', id: 'paste', name: 'Cmd + V', does: 'Light pours down the board, row by row', kind: 'event', speed: true, color: '#B44DFF' },
  { group: 'Shortcuts', id: 'undo', name: 'Cmd + Z', does: 'A ring shrinks back into Z', kind: 'event', speed: true, color: '#FFD000' },
  { group: 'Shortcuts', id: 'save', name: 'Cmd + S', does: 'A green sweep left to right', kind: 'event', speed: true, color: '#3CFF6E' },
  { group: 'Holding', id: 'fn1', name: 'Hold FN1', does: 'Only the keys that do something light up', kind: 'hold' },
  { group: 'Holding', id: 'fn2', name: 'Hold FN2', does: 'Only the keys that do something light up', kind: 'hold' },
  { group: 'Holding', id: 'cmd', name: 'Hold Cmd', does: 'The board takes this color while the background keeps moving, with the shortcut effects on top', kind: 'hold', color: '#7FE9FF' },
  { group: 'Holding', id: 'shift', name: 'Hold Shift', does: 'The letter keys glow, and the number keys light in the second color', kind: 'hold', color: '#FFFFFF', color2: '#FFD000' },
  { group: 'Holding', id: 'alt', name: 'Hold Option', does: 'The board takes this color while the background keeps moving', kind: 'hold', color: '#FFD000' },
  { group: 'Holding', id: 'ctrl', name: 'Hold Ctrl', does: 'The board takes this color while the background keeps moving', kind: 'hold', color: '#FF0000' },
  { group: 'Status', id: 'caps', name: 'Caps Lock', does: 'Every letter key turns this color while Caps Lock is on', kind: 'status', color: '#FF0000' },
  { group: 'Status', id: 'battery', name: 'Battery (FN2 + 8)', does: 'The number row shows the battery out of ten: one bright key per 10% (green, yellow or red), the rest of the ten glow faintly. Press again to hide it', kind: 'event' },
  { group: 'Status', id: 'bt', name: 'Switch Bluetooth (FN2 + 1 to 4)', does: 'The device number glows and a ring spreads from it', kind: 'event', speed: true, color: '#0080FF' },
  { group: 'Status', id: 'speed', name: 'Typing heat', does: 'The faster you type, the redder the board gets. Spam the keys far past typing speed and it blazes and pumps', kind: 'status', color: '#FF0000' },
  { group: 'Status', id: 'idle', name: 'Sleep after 15 minutes', does: 'With no key pressed for 15 minutes the lights turn off. Any key wakes them', kind: 'status' },
  { group: 'Status', id: 'fun', name: 'Quiet for 30 seconds', does: 'Now and then a small light show plays, a different one in a different color every time: a lap around the edge, a drop, a ripple, a wave, rain, a sweep, a firework, a glow, a shooting star. It stops when you type', kind: 'status' },
  { group: 'Assistant', id: 'claude', name: 'Working light', does: 'Codex uses blue. Claude uses the color you choose here. The board pulses 4 times when work finishes.', kind: 'status', color: '#FF3A00', speed: true },
];
export const FUN_SHOWS = ['funEdge', 'funDrop', 'funSweep', 'funRipple', 'funTwinkle', 'funWave', 'funRise', 'funCross', 'funRain', 'funFirework', 'funBloom', 'funStar'];
export const RATE = { slow: 0.55, normal: 1, fast: 1.8 };
export const EVENT_MS = { claudeDone: 1800, backspace: 1300, enter: 1300, space: 1100, esc: 900, tab: 800, numbers: 800, arrows: 800, funEdge: 2300, funDrop: 1900, funSweep: 2500, funRipple: 2500, funTwinkle: 2400, funWave: 2800, funRise: 2100, funCross: 2000, funRain: 2400, funFirework: 2700, funBloom: 2400, funStar: 2500, copy: 900, paste: 900, undo: 800, save: 900, battery: 3000, bt: 1100 };

// How lit key k is for a one-off special. e = { id, t0, i (key), dir, value }
function eventLight(e, k, age) {
  const life = fade(age, EVENT_MS[e.id]);
  switch (e.id) {
    case 'backspace': { // full-height band, 2 keys wide, moving left from Backspace
      const head = 13 - (age / 1000) * 20, back = k.cx - (head + 2); // > 0 once the band has passed
      if (k.cx < head - 0.6) return 0;
      return k.cx < head ? 1 - (head - k.cx) / 0.6 : back <= 0 ? 1 : clamp(1 - back / 3) * life;
    }
    case 'enter': { // the same band, moving right toward Enter
      const head = -0.25 + (age / 1000) * 20, back = head - 2.25 - k.cx;
      if (k.cx > head + 0.6) return 0;
      return k.cx > head ? 1 - (k.cx - head) / 0.6 : back <= 0 ? 1 : clamp(1 - back / 3) * life;
    }
    case 'space': return clamp(1 - Math.abs(Math.hypot((k.cx - SPACE.cx) / 1.6, k.cy - SPACE.cy) - age / 160) / 1.1) * life;
    case 'tab': return k.y === 1 ? front(k.cx, -1 + age / 40, 4) * life : 0;
    case 'numbers': { const o = KEYS[e.i]; return sameCol(k, o) && k.cy >= o.cy ? front(k.cy - o.cy, age / 110, 2) * life : 0; }
    case 'arrows': { // an arrow shape (point, two arms and a shaft) flies across the board and off the far edge
      const p = age / EVENT_MS.arrows;
      if (e.dir === 'left' || e.dir === 'right') {
        const s = e.dir === 'right' ? 1 : -1, tip = e.dir === 'right' ? -2 + p * 20 : 17 - p * 20, dy = Math.abs(k.cy - 2.5);
        const behind = (tip - k.cx) * s; // how far this key sits behind the point
        return Math.abs(behind - dy * 1.1) < 0.6 || (dy < 0.6 && behind > 0 && behind < 4.2) ? 1 : 0;
      }
      const s = e.dir === 'down' ? 1 : -1, tip = e.dir === 'down' ? -2.5 + p * 9.5 : 7 - p * 9.5, dx = Math.abs(k.cx - 7.5);
      const behind = (tip - k.cy) * s;
      return (dx < 4.6 && Math.abs(behind - dx / 1.7) < 0.55) || (dx < 0.8 && behind > 0 && behind < 2.6) ? 1 : 0;
    }
    case 'copy': return clamp(1 - Math.abs(dist(k, key('C')) - age / 80)) * life;
    case 'paste': return front(k.cy, age / 110, 1.5) * life;
    case 'undo': return clamp(1 - Math.abs(dist(k, key('Z')) - (10 - age / 70))) * life;
    case 'save': return front(k.cx, -1 + age / 35, 5) * life;
    case 'funEdge': { // one bright light runs a single lap around the outer keys
      const head = (age / EVENT_MS.funEdge + e.i / COUNT) * RING.length; // one lap, starting from a random spot
      return ringLight(k.i, head, 1, 8, 1, 2.5) * Math.min(1, age / 250, (EVENT_MS.funEdge - age) / 350);
    }
    case 'funDrop': { // a drop falls down one column, then splashes out from the bottom row
      const o = KEYS[e.i], land = KEYS.find((q) => q.y === 4 && sameCol(q, o)) || o; // the bottom key it lands on
      if (age < 750) return sameCol(k, o) ? clamp(1 - Math.abs(k.cy - (-0.9 + (5.4 * age) / 750)) / 0.9) : 0;
      return clamp(1 - Math.abs(Math.hypot(k.cx - land.cx, k.cy - 4.5) - (age - 750) / 170) / 1.1) * fade(age - 750, 1150);
    }
    case 'funSweep': { // a soft slanted band crosses the board, from the left or from the right
      const p = age / EVENT_MS.funSweep, lean = (k.cy - 2.5) * 0.8;
      return clamp(1 - Math.abs((e.flip ? k.cx + lean - (18 - p * 21) : k.cx - lean - (-3 + p * 21))) / 2);
    }
    case 'funRipple': { const o = KEYS[e.i]; return clamp(1 - Math.abs(Math.hypot(k.cx - o.cx, (k.cy - o.cy) * 1.3) - age / 165) / 1.4) * life; } // one ring rolls out from a key
    case 'funTwinkle': { // a handful of keys light up and fade, one after another
      if (rnd(k.i * 7 + e.i) > 0.3) return 0;
      return Math.sin(Math.PI * clamp((age - rnd(k.i + e.i * 3) * 1500) / 900)) ** 1.5;
    }
    case 'funWave': { // a wave line rolls across the board
      const y = 2.5 + 1.8 * Math.sin(k.cx * 0.55 - (age / EVENT_MS.funWave) * 2 * Math.PI + e.i);
      return clamp(1 - Math.abs(k.cy - y)) * Math.min(1, age / 300, (EVENT_MS.funWave - age) / 400);
    }
    case 'funRise': { // a soft band rises from the bottom row to the top, or falls the other way
      const p = age / EVENT_MS.funRise;
      return clamp(1 - Math.abs(k.cy - (e.flip ? -1.5 + p * 8 : 6.5 - p * 8)) / 1.3);
    }
    case 'funCross': { // a line grows along the row and the column of one key, then fades
      const o = KEYS[e.i], reach = age / 100, line = (d, r, tail) => (d <= r ? clamp(1 - (r - d) / tail) : clamp(1 - (d - r) / 1.5));
      return Math.max(k.y === o.y ? line(Math.abs(k.cx - o.cx), reach, 6) : 0, sameCol(k, o) ? line(Math.abs(k.cy - o.cy), reach / 2.5, 3) : 0) * life;
    }
    case 'funRain': { // five drops fall, one after another, each down its own column
      let b = 0;
      for (let j = 0; j < 5; j++) {
        const a = age - j * 280;
        if (a > 0 && a < 1200 && Math.abs(k.cx - (0.5 + rnd(e.i + j * 13) * 14)) < 0.6) b = Math.max(b, clamp(1 - Math.abs(k.cy - (-0.5 + (6 * a) / 1200)) / 0.9));
      }
      return b;
    }
    case 'funFirework': { // a rocket climbs one column, then opens softly into a ring of six sparks that sinks a little and fades
      const o = KEYS[e.i], top = e.flip ? 0.8 : 1.6, t = age - 650, dx = k.cx - o.cx;
      const height = Math.max(top, 5.6 - ((5.6 - top) * age) / 650);
      const rocket = Math.abs(dx) < 0.7 ? 0.7 * clamp(1 - Math.abs(k.cy - height) / 0.9) * (t < 0 ? 1 : clamp(1 - t / 150)) : 0;
      if (t < 0) return rocket;
      const dy = (k.cy - top - (0.6 * t) / 2050) * 1.2;
      const ring = clamp(1 - Math.abs(Math.hypot(dx, dy) - (0.4 + 3.6 * (1 - Math.exp(-t / 500)))) / 1.1);
      return Math.max(rocket, ring * (0.4 + 0.6 * Math.cos(3 * Math.atan2(dy, dx)) ** 2) * Math.min(1, t / 120) * fade(t, 2050));
    }
    case 'funBloom': { // a soft glow swells out of one key, rests, and fades
      const reach = 0.8 + 4.2 * clamp(age / 1000);
      return clamp(1 - dist(k, KEYS[e.i]) / reach) * Math.min(1, age / 400, (EVENT_MS.funBloom - age) / 1200);
    }
    case 'funStar': { // a shooting star: one streak with a tail slants down across the board, from the left or from the right
      const x = e.flip ? 15 - k.cx : k.cx, behind = -1 + (23 * age) / EVENT_MS.funStar - x;
      return clamp(1 - Math.abs(k.cy - (0.5 + x / 5)) / 0.9) * (behind >= 0 ? clamp(1 - behind / 6) : clamp(1 + behind));
    }
    case 'bt': { const o = KEYS[e.i]; return k.i === o.i ? life : clamp(1 - Math.abs(dist(k, o) - age / 110)) * life; }
    default: return 0;
  }
}

export const DEFAULT = {
  bg: { effect: 'stars', colors: THEMES[0].colors },
  press: { effect: 'poptang', colors: THEMES[1].colors },
  specials: Object.fromEntries(SPECIALS.map((s) => [s.id, { on: true, ...(s.color && { color: s.color }), ...(s.color2 && { color2: s.color2 }) }])),
};
// A saved setup, filled in with defaults, with removed effects swapped for the default ones.
export function normalize(saved) {
  const d = structuredClone(DEFAULT), s = { ...d, ...saved, specials: { ...d.specials, ...saved?.specials } };
  if (!BACKGROUNDS.some((b) => b.id === s.bg.effect)) s.bg = { ...s.bg, effect: d.bg.effect };
  if (!PRESSES.some((p) => p.id === s.press.effect)) s.press = { ...s.press, effect: d.press.effect };
  if (['#FF6A00', '#FF1A00'].includes(s.specials.speed.color)) s.specials.speed.color = d.specials.speed.color; // older defaults
  delete s.specials.fun.color; // the quiet-time shows pick their own color now
  if (!s.specials.shift.color2) s.specials.shift.color2 = d.specials.shift.color2;
  if (s.specials.claude.color === '#FF5C1A') s.specials.claude.color = d.specials.claude.color; // looked peach on the real LEDs
  return s;
}

// ---------- everything together ----------
// live = { presses: [{ i, t0, special }], events: [{ id, t0, i, dir }],
//          hold: { fn1, fn2, cmd, shift, alt, ctrl, claude } (0..1), caps, speed (0..1), blaze (0..1),
//          idle (0..1), battery (0..100), bt (0 = USB, 1..4 = Bluetooth device) }
const lum = (h) => Math.max(...toRgb(h)) / 255;
export const CODEX_COLOR = '#008CFF';
export function frame(s, t, live, splitAssistantColor = false) {
  const sp = (id) => s.specials[id] || {};
  const assistantColor = live.assistantColor || sp('claude').color;
  let out = background(s.bg, t);

  if (live.hold.claude && sp('claude').on) {
    // A Claude session is working. It sits right above the background and under everything else: key presses,
    // special keys, held keys and heat all draw over it. The outer keys become its own track: the background leaves them
    // (so the two never clash) and two lights with long tails lap the board, against the direction
    // the edge backgrounds turn and at their own pace.
    out = out.map((c, i) => {
      const k = KEYS[i];
      if (!isEdge(k)) return c;
      // A lap every 2.2 seconds at one steady pace (Slow and Fast change it), tails 9 keys long with a clear dark gap
      // behind each, so it always reads as moving. On the dark track the light is simply its own color.
      const head = -((t * (RATE[sp('claude').speed] || 1)) / 2200) * RING.length;
      let color = assistantColor;
      let light = ringLight(i, head, splitAssistantColor ? 1 : 2, 9, -1, 3);
      if (splitAssistantColor) {
        const blue = ringLight(i, head + RING.length / 2, 1, 9, -1, 3);
        if (blue > light) { light = blue; color = CODEX_COLOR; }
        else color = sp('claude').color;
      }
      return mix(c, dim(color, light ** 1.5), live.hold.claude);
    });
  }


  // Holding Cmd, Option or Ctrl recolors the board but keeps the background moving underneath:
  // lit keys take the new color at their own brightness, dark keys get a faint wash.
  const lit = s.bg.level ?? BG_DEFAULTS.level;
  for (const id of ['cmd', 'alt', 'ctrl']) {
    const h = live.hold[id];
    if (h && sp(id).on) out = out.map((c) => mix(c, dim(sp(id).color, 0.3 + 0.7 * Math.min(1, lum(c) / lit)), h));
  }

  if (s.press.effect !== 'none') {
    for (const p of live.presses) {
      const age = (t - p.t0) * (s.press.speed ?? 1), o = KEYS[p.i];
      if (age < 0 || age > PRESS_MS[s.press.effect]) continue;
      if (p.special && sp(p.special).on) continue; // a key with its own special effect skips the regular one
      out = out.map((c, i) => {
        const b = pressLight(s.press.effect, o, KEYS[i], age, Math.floor(p.t0), p);
        return b > 0 ? cover(c, turnOf(s.press.colors, p.n || 0), b) : b < 0 ? dim(c, 1 + b) : c;
      });
    }
  }

  let dip = 0, battery = null, pulse = 0, pulseColor = assistantColor, pulseHalf;
  const onTop = []; // special key effects, drawn last so nothing ever cuts them off
  for (const e of live.events) {
    const age = (t - e.t0) * (RATE[sp(e.id).speed] || 1);
    if (e.id === 'claudeDone') { // four soft pulses
      if (sp('claude').on && age < EVENT_MS.claudeDone) {
        const level = Math.max(...[0, 1, 2, 3].map((n) => Math.sin(Math.PI * clamp((age - n * 440) / 360))));
        if (level > pulse) { pulse = level; pulseColor = e.color || assistantColor; pulseHalf = e.half; }
      }
      continue;
    }
    if (e.id.startsWith('fun')) { // the quiet-time light shows: each one in its own color, shifting a little across the board
      if (sp('fun').on && age <= EVENT_MS[e.id]) out = out.map((c, i) => cover(c, hsv(((e.hue ?? 190) + KEYS[i].cx * 3) % 360), eventLight(e, KEYS[i], age)));
      continue;
    }
    if (!sp(e.id).on || age < 0 || age > EVENT_MS[e.id]) continue;
    if (e.id === 'esc') { dip = Math.max(dip, age < 250 ? age / 250 : 1 - (age - 250) / 650); continue; }
    if (e.id === 'battery') { battery = { v: e.value ?? live.battery ?? 70, env: Math.min(clamp(age / 150), clamp((3000 - age) / 300)) }; continue; }
    onTop.push({ e, age });
  }

  // Held FN1 or FN2: only the keys that do something stay lit. After FN2 + 6, 7, 9 or 0 the board shows the
  // lights themselves instead, so the change you just made is plain to see, and only those four keys stay lit.
  const fnLayers = (out) => {
    for (const id of ['fn1', 'fn2']) {
      const h = live.hold[id];
      if (!h || !sp(id).on) continue;
      const layer = Array(COUNT).fill(OFF);
      for (const g of FN_MAPS[id]) for (const i of g.keys) layer[i] = g.color;
      const see = id === 'fn2' ? live.pick || 0 : 0; // 0 = the cheat sheet, 1 = the lights with the four picking keys
      if (id === 'fn2') {
        layer[key('9').i] = hsv((t / 8) % 360);            // the color switcher shows what it does
        if (live.bt) layer[NUMBER_ROW[live.bt - 1]] = '#FFFFFF'; // the Bluetooth device in use (none: the cable)
        layer[key('5').i] = sp('claude').on ? sp('claude').color : '#FFFFFF'; // the Claude light switch: its color while on
        for (const i of PICKERS) layer[i] = i === key('9').i ? layer[i] : FN_MAPS.fn2.find((g) => g.keys.includes(i)).color;
      }
      out = out.map((c, i) => mix(c, layer[i], h * (PICKERS.has(i) ? 1 : 1 - see)));
    }
    return out;
  };
  const batteryRow = (out) => { // on top of everything, FN2 cheat sheet included
    if (!battery) return out;
    const n = Math.round(battery.v / 10), col = battery.v < 20 ? '#FF0000' : battery.v < 50 ? '#FFD000' : '#3CFF6E';
    NUMBER_ROW.forEach((i, j) => { out[i] = mix(out[i], j < n ? col : '#2C2C2C', battery.env); }); // the rest of the ten glow faintly: 7 lit reads as 7 out of 10
    return out;
  };
  // Lights switched off with FN2 + 0: everything is dark except what FN shows while you hold it.
  if (live.off) return batteryRow(fnLayers(Array(COUNT).fill(OFF)));
  out = fnLayers(out);
  if (live.hold.shift && sp('shift').on) { // letters in one color, the number row (symbols) in the other
    for (const i of LETTERS) out[i] = mix(out[i], sp('shift').color, live.hold.shift);
    for (const i of NUMBER_ROW) out[i] = mix(out[i], sp('shift').color2 || sp('shift').color, live.hold.shift);
  }
  if (live.speed && sp('speed').on) { // typing heat: a red wash that grows with speed, blazing and pumping past typing speed
    out = out.map((c) => mix(c, sp('speed').color, 0.6 * live.speed));
    if (live.blaze) out = out.map((c) => mix(c, dim(sp('speed').color, 0.8 + 0.2 * Math.sin(t / 60)), 0.95 * live.blaze));
  }
  if (live.caps && sp('caps').on) for (const i of [...LETTERS, CAPS]) out[i] = sp('caps').color;
  // Special keys always play in full, over the FN keys, heat and Caps Lock.
  // Space has no color of its own: its ripple uses the Key press colors.
  for (const { e, age } of onTop) out = out.map((c, i) => cover(c, e.id === 'space' ? turnOf(s.press.colors, e.n || 0) : sp(e.id).color, eventLight(e, KEYS[i], age)));
  if (pulse) out = out.map((c, i) => pulseHalf && ((KEYS[i].y >= 3) !== (pulseHalf === 'bottom')) ? c : cover(c, pulseColor, pulse));
  out = batteryRow(out);
  if (dip) out = out.map((c) => dim(c, 1 - 0.95 * clamp(dip)));
  if (live.idle && sp('idle').on) out = out.map((c) => dim(c, 1 - live.idle)); // asleep: lights off
  return out;
}
