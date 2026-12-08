// The setup packed into bytes for the keyboard, which runs the same lights on its own when the Mac is not
// driving it (on Bluetooth, on a charger, with the light server off). The layout must match setup_t in
// firmware/tamer/lights.c. Ids are positions in the lists of effects.js, so both sides are built from one source.
import { BACKGROUNDS, PRESSES, SPECIALS, BG_DEFAULTS } from './effects.js';

export const SETUP_VERSION = 1, SETUP_SIZE = 146, MAX_COLORS = 6;
const rgbOf = (h) => { const n = parseInt((h || '#000000').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const SPEEDS = { slow: 0, normal: 1, fast: 2 };

// 19 bytes: how many colors (0 = rainbow), then up to 6 colors. Longer sets are thinned evenly.
function colorSet(colors) {
  const out = new Array(1 + MAX_COLORS * 3).fill(0);
  if (colors === 'rainbow') return out;
  let list = colors.length ? colors : ['#FFFFFF'];
  if (list.length > MAX_COLORS) list = Array.from({ length: MAX_COLORS }, (_, j) => colors[Math.round((j * (colors.length - 1)) / (MAX_COLORS - 1))]);
  out[0] = list.length;
  list.forEach((c, j) => rgbOf(c).forEach((v, n) => { out[1 + j * 3 + n] = v; }));
  return out;
}

export function encodeSetup(s) {
  const b = [
    SETUP_VERSION, s.brightness ?? 4,
    Math.max(0, BACKGROUNDS.findIndex((x) => x.id === s.bg.effect)),
    Math.round((s.bg.speed ?? BG_DEFAULTS.speed) * 10), Math.round((s.bg.amount ?? BG_DEFAULTS.amount) * 100), Math.round((s.bg.level ?? BG_DEFAULTS.level) * 100),
    ...colorSet(s.bg.colors),
    Math.max(0, PRESSES.findIndex((x) => x.id === s.press.effect)), Math.round((s.press.speed ?? 1) * 10),
    ...colorSet(s.press.colors),
  ];
  for (const sp of SPECIALS) { const st = s.specials[sp.id] || {}; b.push((st.on ? 1 : 0) | ((SPEEDS[st.speed] ?? 1) << 1)); }
  for (const sp of SPECIALS) b.push(...rgbOf((s.specials[sp.id] || {}).color));
  b.push(...rgbOf(s.specials.shift?.color2 || s.specials.shift?.color));
  b.push(b.reduce((a, v) => a ^ v, 0x5a)); // check byte
  return b;
}
