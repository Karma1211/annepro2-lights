/* The keyboard's own light engine: it runs the same lights as the Mac page when no Mac is driving the keys
 * (on Bluetooth, on a charger, with the light server off).
 *
 * A port of studio/effects.js and studio/live.js to whole-number math, because the chip (Cortex-M0+) has no
 * floating point. Values are fixed point, 1024 = 1.0 ("q"). Angles are turns, 65536 = once around.
 * firmware/test/run.mjs checks every effect in here against the page's own code.
 *
 * This program is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License as published by the Free Software Foundation, either version 2 of the
 * License, or (at your option) any later version.
 */
#define LIGHTS_TABLES
#include "lights.h"
#include <string.h>

typedef int32_t q;
#define ONE 1024
#define Q(x) ((q)((x) * 1024.0 + ((x) < 0 ? -0.5 : 0.5)))
typedef struct { uint8_t r, g, b; } rgb;
static const rgb BLACK = {0, 0, 0}, WHITE = {255, 255, 255};

// ---------- math ----------
static inline q qmul(q a, q b) { return (a * b) >> 10; }
static __attribute__((noinline)) q qclamp(q v) { return v < 0 ? 0 : v > ONE ? ONE : v; }
static inline q qabs(q v) { return v < 0 ? -v : v; }
static inline q qmax(q a, q b) { return a > b ? a : b; }
static inline q qmin(q a, q b) { return a < b ? a : b; }
static q smooth_u(q u) { u = qclamp(u); return (u * u * (3 * ONE - 2 * u)) >> 20; }
// smooth(a, b, x) with a and b written as plain numbers
#define SMOOTH(a, b, x) smooth_u((((x) - Q(a)) * (q)(1024.0 / ((b) - (a)) + ((b) > (a) ? 0.5 : -0.5))) >> 10)
#define DIVQ(x, d) (((x) * Q(1.0 / (d))) >> 10) // x / d for a plain number d
// age (ms) / d, as q. Good for ages up to a few seconds.
#define AGE(age, d) (((age) * (int32_t)(1048576.0 / (d) + 0.5)) >> 10)
#define FADE(age, ms) qclamp(ONE - AGE(age, ms))

// The same repeatable random number as rnd() in effects.js, 0..65535.
static uint32_t rnd16(uint32_t n) {
    uint32_t x = (n * 0x9E3779B1u) ^ 0x85EBCA6Bu;
    x = (x ^ (x >> 15)) * 0x2C1B3C6Du;
    x = (x ^ (x >> 12)) * 0x297A2D39u;
    x ^= x >> 15;
    return x >> 16;
}
#define RNDQ(n) ((q)(rnd16(n) >> 6))

static uint32_t isqrt(uint32_t v) {
    uint32_t r = 0, b = 1u << 30;
    while (b > v) b >>= 2;
    while (b) {
        if (v >= r + b) { v -= r + b; r = (r >> 1) + b; } else r >>= 1;
        b >>= 2;
    }
    return r;
}
static q qhyp(q dx, q dy) { return (q)isqrt((uint32_t)(dx * dx + dy * dy)); }
static q qsqrt(q v) { return v <= 0 ? 0 : (q)isqrt((uint32_t)v * 1024u); }

static q qsin(uint32_t turn) {
    uint32_t a = turn & 0xFFFF, f = a & 0x3FFF;
    if (a & 0x4000) f = 0x4000 - f;
    uint32_t n = f >> 8, v = SIN_T[n];
    if (n < 64) v += ((SIN_T[n + 1] - v) * (f & 0xFF)) >> 8;
    return a & 0x8000 ? -(q)(v >> 4) : (q)(v >> 4);
}
#define qcos(turn) qsin((turn) + 0x4000)

// exp(-x), x >= 0
static q qexpn(q x) {
    if (x <= 0) return ONE;
    if (x >= 8 * ONE) return 0;
    uint32_t n = (uint32_t)x >> 7, v = EXP_T[n];
    v -= ((v - EXP_T[n + 1]) * ((uint32_t)x & 127)) >> 7;
    return (q)(v >> 6);
}
// v ** e for v in 0..1
static q qpow(q v, q e) {
    if (v <= 0) return 0;
    if (v >= ONE) return ONE;
    int msb = 9;
    while (!(v >> msb)) msb--;
    uint32_t m = ((uint32_t)v << (10 - msb)) - 1024, n = m >> 6;
    q l2 = (q)(LOG2_T[n] + (((LOG2_T[n + 1] - LOG2_T[n]) * (m & 63)) >> 6));
    q nln = (((10 - msb) * ONE - l2) * 710) >> 10; // -ln(v)
    return qexpn((e * nln) >> 10);
}
// The direction of (x, y) as a turn 0..65535.
static uint32_t qatan2(q y, q x) {
    q ax = qabs(x), ay = qabs(y);
    if (!ax && !ay) return 0;
    q z = ax >= ay ? (ay * 1024) / ax : (ax * 1024) / ay;
    int32_t a = (qmul(z, Q(0.7853981634) + qmul(Q(0.273), ONE - z)) * 2608) >> 8;
    if (ax < ay) a = 16384 - a;
    if (x < 0) a = 32768 - a;
    if (y < 0) a = -a;
    return (uint32_t)a & 0xFFFF;
}

static inline uint32_t tph(uint32_t t, uint32_t k) { return (t * k) >> 16; }                                   // time as a turn
#define TKR(d) ((uint32_t)(683565275.5764316 / (d)))                                                          // for sin(t / d)
#define TKT(d) ((uint32_t)(4294967296.0 / (d)))                                                               // for t / d, in turns
#define RAD(x, c) (((x) * (int32_t)((c) * 2607.5945876176133 + ((c) < 0 ? -0.5 : 0.5))) >> 8)                 // x (q) * c radians, as a turn
#define RADC(c) ((int32_t)((c) * 10430.378350470453))                                                         // c radians as a turn
#define U16(x, c) (((x) * (int32_t)((c) * 65536.0 + 0.5)) >> 10)                                              // x (q) * c, 65536 = 1.0
#define PHI(r16) (((r16) * 62582u) >> 16)                                                                     // rnd * 6 radians, as a turn
// 2^32 / period, for a period of base + rnd * range ms. rad: the period is 2 pi times that (for sin(t / ms)).
static uint32_t kper(uint32_t base, uint32_t range, uint32_t r16, int rad) {
    uint64_t k = ((uint64_t)1 << 48) / (((uint64_t)base << 16) + (uint64_t)r16 * range);
    return rad ? (uint32_t)((k * 683565276u) >> 32) : (uint32_t)k;
}

// ---------- colors ----------
static rgb dim(rgb c, q b) {
    b = qclamp(b);
    c.r = (uint8_t)((c.r * b + 512) >> 10); c.g = (uint8_t)((c.g * b + 512) >> 10); c.b = (uint8_t)((c.b * b + 512) >> 10);
    return c;
}
static rgb mix(rgb a, rgb b, q t) {
    t = qclamp(t);
    a.r = (uint8_t)(a.r + (((b.r - a.r) * t + 512) >> 10)); a.g = (uint8_t)(a.g + (((b.g - a.g) * t + 512) >> 10)); a.b = (uint8_t)(a.b + (((b.b - a.b) * t + 512) >> 10));
    return a;
}
static rgb hue(uint32_t h) { // a full-strength color of the rainbow, h is a turn
    uint32_t h6 = (h & 0xFFFF) * 6;
    uint8_t  o[3];
    for (int j = 0; j < 3; j++) {
        int32_t k = (int32_t)(((5 - 2 * j) * 65536u + h6) % (6 * 65536u)), m = qmin(k, 4 * 65536 - k);
        m    = m < 0 ? 0 : m > 65536 ? 65536 : m;
        o[j] = (uint8_t)((255 * (65536 - m) + 32768) >> 16);
    }
    return (rgb){o[0], o[1], o[2]};
}
static rgb col(const uint8_t *p) { return (rgb){p[0], p[1], p[2]}; }
// A color from a set at position u (65536 = 1.0). A set is: how many colors (0 = rainbow), then the colors.
static rgb along(const uint8_t *cs, int32_t u, int loop) {
    uint32_t n = cs[0];
    if (!n) return hue((uint32_t)u);
    if (n == 1) return col(cs + 1);
    uint32_t uu = loop ? ((uint32_t)u & 0xFFFF) : (u < 0 ? 0 : (uint32_t)u);
    if (uu > 65529) uu = 65529;
    uint32_t s = (loop ? n : n - 1) * uu, i = s >> 16, j = i + 1 == n ? 0 : i + 1;
    return mix(col(cs + 1 + 3 * i), col(cs + 1 + 3 * j), (q)((s & 0xFFFF) >> 6));
}
static rgb pick(const uint8_t *cs, uint32_t n) { // a color picked at random per key
    uint32_t r = rnd16(n * 3);
    return cs[0] ? col(cs + 1 + 3 * ((r * cs[0]) >> 16)) : hue(r);
}
static rgb turn_of(const uint8_t *cs, uint32_t n) { // the color of one key press
    return cs[0] ? col(cs + 1 + 3 * (n % cs[0])) : hue((((n * 47) % 360) * 65536u) / 360);
}
static rgb cover(rgb bg, rgb c, q s) { // an effect covers a key with its own color
    if (s <= 0) return bg;
    return mix(bg, dim(c, Q(0.4) + qmul(Q(0.6), qclamp(s))), smooth_u((s * Q(1 / 0.3)) >> 10));
}

// ---------- the setup (the bytes studio/onboard.js packs) ----------
static uint8_t S[SETUP_SIZE];
#define S_BRIGHT S[1]
#define S_BG S[2]
#define S_BG_SPEED S[3]
#define S_BG_AMOUNT S[4]
#define S_BG_LEVEL S[5]
#define S_BG_COLORS (&S[6])
#define S_PRESS S[25]
#define S_PRESS_SPEED S[26]
#define S_PRESS_COLORS (&S[27])
#define SP_ON(id) (S[46 + (id)] & 1)
#define SP_RATE(id) (RATES[(S[46 + (id)] >> 1) & 3])
#define SP_COLOR(id) col(&S[70 + 3 * (id)])
static const uint8_t codex_color[] = {0, 140, 255};
#define ASSISTANT_COLOR(blue) col((blue) ? codex_color : &S[70 + 3 * SP_claude])
#define S_SHIFT2 col(&S[142])
static const uint16_t RATES[4] = {Q(0.55), ONE, Q(1.8), ONE};
static const uint8_t  LEVELS[5] = {8, 11, 14, 17, 20}; // brightness steps, in twentieths

// ---------- what is happening on the keys ----------
#define MAXP 12
#define MAXE 8
#define MAXT 32
enum { H_fn1, H_fn2, H_cmd, H_shift, H_alt, H_ctrl, H_claude, H_COUNT };
typedef struct { uint32_t t0; uint16_t n; uint8_t i, from, special; } press_t;
typedef struct { uint32_t t0; uint16_t n, hue; uint8_t id, i, arg; } event_t; // arg: arrow direction, flip, or battery percent
static struct {
    press_t  p[MAXP];
    event_t  e[MAXE];
    uint32_t typed[MAXT], last_typed, next_fun, fn_at[2], rng;
    q        hold[H_COUNT], pick, speed, blaze, idle;
    uint8_t assistant_mode;
    uint8_t pulse_mode;
    uint32_t claude_since; // when the Claude light was last switched
    uint16_t count, fun_hue;
    uint8_t  np, ne, nt, holding, mods, fn_down, caps, picking, off, battery, bt, last_key;
    uint8_t  bag[NFUN], nbag, last_fun, dirty, changed, plain;
} L;

// ---------- one frame's shared numbers ----------
typedef struct { int32_t age; q life, v[6]; rgb c; uint8_t on; } pframe_t;
typedef struct { int32_t age; q life, v[5]; rgb c; uint8_t kind; } eframe_t; // kind 1: under the FN keys (quiet-time shows), 2: on top
static struct {
    uint32_t now, t;
    q        amount, lit, peak, s[6], colv[15], dip, batt_env, pulse, chead;
    rgb      col0, col1, batt_col;
    struct { int16_t x, y, w; } pt[36];
    pframe_t pf[MAXP];
    eframe_t ef[MAXE];
    uint8_t  npt, n, flag, batt_n, bright;
} F;
static uint32_t KC[NKEYS]; // per key, column or row time factors of the current background
static uint8_t  kc_for = 255;

static q am(q lo, q mid, q hi) { // the Amount slider: lo at 0, mid at the middle, hi at the top
    int32_t pct = S_BG_AMOUNT, n = pct < 50 ? (mid - lo) * pct : (hi - mid) * (pct - 50); // from the stored percent, so it is the page's number exactly
    return (pct < 50 ? lo : mid) + (n < 0 ? n - 25 : n + 25) / 50;
}
// How bright outer key i is under lights running around the lap. head and lap in key widths (q).
static __attribute__((noinline)) q ringlight(uint8_t i, q head, q lap, q itail, q ilead, int dir) {
    q mid = RING_MID[i], best = 0;
    if (mid < 0) return 0;
    for (q x = mid - 512; x <= mid + 512; x += 256) {
        q b = (dir * (head - x)) % lap;
        if (b < 0) b += lap;
        best = qmax(best, qmax(ONE - ((b * itail) >> 10), ONE - (((lap - b) * ilead) >> 10)));
    }
    return qclamp(best);
}
static q front(q d, q reach, q itail) { return d <= reach ? qclamp(ONE - (((reach - d) * itail) >> 10)) : qclamp(ONE - (d - reach) * 2); }
static int same_col(const keygeo_t *k, const keygeo_t *o) { return k->x <= o->cx && o->cx < k->x + k->w; }
static q   dist(const keygeo_t *a, const keygeo_t *b) { return qhyp(a->cx - b->cx, a->cy - b->cy); }
static q   star(uint8_t i) { q v = qsin(tph(F.t, KC[i]) + rnd16(i + 99u)); return v > 0 ? v : 0; }

// ---------- backgrounds ----------
static void bg_begin(void) {
    const uint8_t *c = S_BG_COLORS;
    uint32_t       t = F.t;
    uint8_t        fx = S_BG, group = fx == BG_stars || fx == BG_galaxy || fx == BG_shooting ? 1 : fx == BG_equalizer || fx == BG_spectrum ? 2 : fx == BG_rain ? 3 : fx == BG_meter ? 4 : 0;
    if (group != kc_for) {
        kc_for = group;
        if (group == 1) for (uint32_t i = 0; i < NKEYS; i++) KC[i] = kper(5000, 7000, rnd16(i), 0);
        if (group == 2) for (uint32_t i = 0; i < 15; i++) KC[i] = kper(900, 700, rnd16(i), 1);
        if (group == 3) for (uint32_t i = 0; i < 15; i++) KC[i] = kper(2400, 1800, rnd16(i), 0);
        if (group == 4) for (uint32_t i = 0; i < 5; i++) KC[i] = kper(1400, 1000, rnd16(i), 1);
    }
    F.npt = 0; F.flag = 0;
    switch (fx) {
        case BG_stars: F.s[0] = am(Q(20), Q(8), Q(2)); break;
        case BG_galaxy: F.s[0] = am(Q(22), Q(10), Q(3)); break;
        case BG_shooting: {
            uint32_t turn = (uint32_t)am(14000, 8000, 3500), n = t / turn;
            q        p = (q)(((t % turn) * 1024) / 1500);
            F.flag = p < Q(1.5);
            F.s[0] = (q)((rnd16(n * 3) * 9) >> 6) - Q(2) + 9 * p;
            F.s[1] = -ONE + qmul(p, Q(5.5));
            F.col1 = dim(along(c, 65536, 0), F.peak);
            break;
        }
        case BG_lava:
            for (int j = 0; j < 4; j++) {
                F.pt[j].x = (int16_t)(Q(7.5) + qmul(Q(7.5), qsin(tph(t, 683565276u / (uint32_t)(3600 + j * 500)) + (uint32_t)(j * RADC(2.4)))));
                F.pt[j].y = (int16_t)(Q(2.5) + qmul(Q(2.4), qsin(tph(t, 683565276u / (uint32_t)(2900 + j * 400)) + (uint32_t)(j * RADC(1.3)))));
            }
            F.s[0] = (1024 * 1024) / am(Q(11), Q(5), Q(1.6));
            break;
        case BG_comet: {
            int tail = (am(Q(4), Q(10), Q(18)) + 512) >> 10, comets = F.amount > Q(0.75) ? 2 : 1;
            for (int n = 0; n < comets; n++) {
                q w = ONE;
                for (int j = 0; j < tail; j++, w = (w * 819) >> 10) {
                    uint32_t tt = t - (uint32_t)(j * 110) + (uint32_t)(n * 5300);
                    F.pt[F.npt].x = (int16_t)(Q(7.5) + qmul(Q(7.6), qsin(tph(tt, TKR(3100)))));
                    F.pt[F.npt].y = (int16_t)(Q(2) + qmul(Q(2.2), qsin(tph(tt, TKR(1900)))));
                    F.pt[F.npt++].w = (int16_t)w;
                }
            }
            F.col0 = along(c, (int32_t)tph(t, TKT(9000)), 1);
            break;
        }
        case BG_storm: {
            uint32_t turn = (uint32_t)am(13000, 7000, 3200), n = t / turn;
            int32_t  age = (int32_t)(t % turn);
            F.s[0] = age < 320 ? smooth_u((age * 1024) / 320) : qexpn(((age - 320) * 1024) / 500);
            F.s[1] = Q(1.5) + (q)((rnd16(n * 7) * 12) >> 6);
            F.s[2] = (q)((rnd16(n * 7 + 3) * 5) >> 6);
            F.col1 = dim(along(c, 0, 0), F.peak);
            break;
        }
        case BG_pool:
            F.s[0] = am(Q(0.45), Q(0.85), Q(1.6));
            F.s[1] = (1024 * 1024) / (am(Q(0.1), Q(0.25), Q(0.6)) - F.s[0]);
            break;
        case BG_spectrum:
        case BG_equalizer:
            F.s[0] = fx == BG_spectrum ? am(Q(0.5), Q(1.3), Q(2.1)) : am(Q(1), Q(2.5), Q(4));
            for (uint32_t j = 0; j < 15; j++) F.colv[j] = qsin(tph(t, KC[j]) + PHI(rnd16(j + 5)));
            break;
        case BG_meter:
            for (uint32_t y = 0; y < 5; y++) F.colv[y] = am(Q(4), Q(8), Q(12)) + 4 * qsin(tph(t, KC[y]) + PHI(rnd16(y + 5))) + qmul(Q(0.8), qsin(tph(t, TKR(900)) + y * (uint32_t)RADC(1)));
            break;
        case BG_wind:
            F.s[0] = am(Q(1), Q(2.2), Q(3.6));
            F.s[1] = Q(0.6) + qmul(Q(0.4), qsin(tph(t, TKR(5300))));
            for (uint32_t j = 0; j < 15; j++) F.colv[j] = qsin(PHI(rnd16(j)) + tph(t, TKR(2100)));
            break;
        case BG_flame:
            F.s[0] = am(Q(0.8), Q(1.6), Q(2.6));
            for (uint32_t j = 0; j < 15; j++) F.colv[j] = qsin(tph(t, TKR(1700)) + PHI(rnd16(j)));
            for (uint32_t j = 0; j < 2; j++) { // two tongues of flame
                uint32_t per = 5200 + j * 2300, tt = t + j * 3375, n = tt / per;
                q        fr = (q)(((tt % per) * 2560) / per), sp = fr < ONE ? qsin((uint32_t)fr * 32) : 0;
                F.pt[j].w = (int16_t)(3 * qmul(sp, qsqrt(sp)));
                F.pt[j].x = (int16_t)(ONE + (q)((rnd16(n * 11 + j) * 13) >> 6));
            }
            break;
        case BG_mood: F.col0 = dim(along(c, (int32_t)tph(t, TKT(90000)), 1), F.lit); break;
        case BG_horizon:
            F.s[0] = am(Q(0.75), Q(0.45), Q(0.05));
            F.s[1] = (1024 * 1024) / (ONE - F.s[0]);
            break;
        case BG_fireflies:
            F.npt = (uint8_t)((am(Q(2), Q(6), Q(14)) + 512) >> 10);
            for (int j = 0; j < F.npt; j++) {
                F.pt[j].x = (int16_t)(Q(7.5) + qmul(Q(7), qsin(tph(t, 683565276u / (uint32_t)(4200 + j * 700)) + (uint32_t)(j * RADC(2.3)))));
                F.pt[j].y = (int16_t)(Q(2) + qmul(Q(2.2), qsin(tph(t, 683565276u / (uint32_t)(3100 + j * 500)) + (uint32_t)(j * RADC(1.7)))));
                F.pt[j].w = (int16_t)(Q(0.55) + qmul(Q(0.45), qsin(tph(t, TKR(1500)) + (uint32_t)(j * RADC(2)))));
            }
            break;
        case BG_rain: {
            uint32_t thr = (uint32_t)am(Q(0.3), ONE, ONE) << 6;
            F.s[0] = (1024 * 1024) / am(Q(1.6), Q(1.6), Q(3.5));
            for (uint32_t j = 0; j < 15; j++) F.colv[j] = rnd16(j + 40) > thr ? -30000 : (q)((((tph(t, KC[j]) + rnd16(j + 7)) & 0xFFFF) * 7680u) >> 16) - Q(1.5);
            break;
        }
        case BG_rings:
            F.n = F.amount < Q(0.34) ? 1 : F.amount < Q(0.67) ? 2 : 3;
            for (uint32_t j = 0; j < F.n; j++) F.s[j] = (q)((((tph(t, TKT(7000)) + j * 65536u / F.n) & 0xFFFF) * 7) >> 6);
            break;
        case BG_stripes: F.s[0] = am(Q(0.85), Q(0.5), Q(0.15)) - Q(0.2); break;
        case BG_edge: {
            F.n = F.amount < Q(0.34) ? 1 : F.amount < Q(0.67) ? 2 : 3;
            F.s[0] = (q)(((t % 8000) * RING_LEN) / 8000);
            F.s[1] = RING_LEN / F.n;
            F.s[2] = (1024 * 1024) / ((F.s[1] * 666) >> 10); // the tail is 0.65 of the gap between lights
            break;
        }
        case BG_spotlight:
            F.pt[0].x = (int16_t)(Q(7.5) + qmul(Q(6), qsin(tph(t, TKR(4300)))));
            F.pt[0].y = (int16_t)(Q(2.5) + qmul(Q(1.8), qsin(tph(t, TKR(3100)))));
            F.s[0] = am(Q(2.2), Q(4), Q(7.5));
            F.s[1] = (1024 * 1024) / (ONE - F.s[0]);
            F.col0 = along(c, (int32_t)tph(t, TKT(20000)), 1);
            break;
        case BG_nebula: F.s[0] = am(0, Q(0.4), Q(0.8)); break;
        default: break;
    }
}

static rgb bg_pixel(uint8_t i) {
    const keygeo_t *k = &KEY[i];
    const uint8_t  *c = S_BG_COLORS;
    uint32_t        t = F.t;
    q               cx = k->cx, cy = k->cy, lit = F.lit, peak = F.peak;
    uint32_t        cl = (uint32_t)cx >> 10; // the key's column
    switch (S_BG) {
        case BG_stars: return dim(pick(c, i), qmul(peak, qpow(star(i), F.s[0])));
        case BG_galaxy: {
            q u = Q(0.5) + (qsin((uint32_t)RAD(cx, 0.45) + tph(t, TKR(5200))) >> 2) + (qsin((uint32_t)RAD(cy, 0.9) - tph(t, TKR(7000))) >> 2);
            q cloud = SMOOTH(0.1, 0.9, qsin((uint32_t)(RAD(cx, 0.3) + RAD(cy, 0.7)) + tph(t, TKR(4000))) + qsin((uint32_t)(RAD(cx, 0.21) - RAD(cy, 0.5)) - tph(t, TKR(6100))));
            return mix(dim(along(c, u * 64 + (int32_t)tph(t, TKT(40000)), 1), qmul(qmul(lit, Q(0.6)), cloud)), dim(pick(c, i), peak), qpow(star(i), F.s[0]));
        }
        case BG_shooting: {
            q   v = star(i), streak = 0;
            v = qmul(v, v); v = qmul(v, v); v = qmul(v, v);
            if (F.flag) { // soft at the head, soft at the sides, a five-key tail
                q dx = cx - F.s[0], dy = cy - F.s[1], back = -((dx * Q(0.85) + dy * Q(0.52)) >> 10), off = qabs(dx * Q(0.52) - dy * Q(0.85)) >> 10;
                streak = qmul(qclamp(ONE - DIVQ(off, 0.9)), back < 0 ? qclamp(ONE + DIVQ(back, 1.2)) : qclamp(ONE - DIVQ(back, 5)));
            }
            return mix(dim(pick(c, i), qmul(peak, v)), F.col1, streak);
        }
        case BG_lava: {
            q d = 0;
            for (int j = 0; j < 4; j++) {
                q dx = cx - F.pt[j].x, dy = qmul(cy - F.pt[j].y, Q(1.4));
                d += qexpn((((dx * dx + dy * dy) >> 10) * F.s[0]) >> 10);
            }
            return dim(along(c, U16(cx, 0.5 / 15) + U16(cy, 0.2 / 5) + (int32_t)tph(t, TKT(30000)), 1), qmul(lit, ONE - SMOOTH(0.3, 0.65, d)));
        }
        case BG_comet: {
            q b = 0;
            for (int j = 0; j < F.npt; j++) {
                q dx = cx - F.pt[j].x, dy = cy - F.pt[j].y;
                if (dx * dx + dy * dy < Q(1.1) * Q(1.1)) b = qmax(b, qmul(ONE - DIVQ(qhyp(dx, dy), 1.1), F.pt[j].w));
            }
            return dim(F.col0, qmul(peak, b));
        }
        case BG_storm: {
            q cloud = SMOOTH(-0.3, 0.5, qsin((uint32_t)RAD(cx, 0.5) + tph(t, TKR(3300))) + qsin((uint32_t)RAD(cy, 1.1) - tph(t, TKR(4700))));
            q dx = cx - F.s[1], dy = qmul(cy - F.s[2], Q(1.5));
            q glow = qmul(F.s[0], qexpn((((dx * dx + dy * dy) >> 10) * Q(1.0 / 9)) >> 10));
            return mix(dim(along(c, U16(cx, 1.0 / 15) + (int32_t)tph(t, TKT(60000)), 1), qmul(qmul(lit, Q(0.55)), cloud)), F.col1, glow);
        }
        case BG_pool: {
            q v = qsin((uint32_t)RAD(cx, 0.9) + tph(t, TKR(1900))) + qsin((uint32_t)RAD(cy, 1.7) - tph(t, TKR(2600))) + qsin((uint32_t)RAD(cx + cy, 0.6) + tph(t, TKR(3300)));
            return dim(along(c, U16(cx + 2 * cy, 1.0 / 25) + (int32_t)tph(t, TKT(50000)), 1), qmul(lit, smooth_u(((qabs(v) - F.s[0]) * F.s[1]) >> 10)));
        }
        case BG_spectrum: {
            q h = F.s[0] + qmul(Q(1.2), F.colv[cl]), dy = qabs(cy - Q(2.5));
            return dim(along(c, U16(dy, 1 / 2.2), 0), qmul(lit, SMOOTH(0, 0.8, h + Q(0.4) - dy)));
        }
        case BG_meter: return dim(along(c, U16(cx, 1.0 / 15), 0), qmul(lit, SMOOTH(0, 1.6, F.colv[k->y] - cx)));
        case BG_wind: {
            q gust = qmul(qsin((uint32_t)RAD(cx, 0.55) - tph(t, TKR(950))), F.s[1]), h = F.s[0] + qmul(Q(1.3), gust) + qmul(Q(0.4), F.colv[cl]);
            return dim(along(c, 65536 - U16(cy, 1 / 4.5), 0), qmul(lit, SMOOTH(0, 1, h - (Q(4.5) - cy))));
        }
        case BG_mood: return F.col0;
        case BG_horizon: return dim(along(c, U16(cx, 1.0 / 15) + (int32_t)tph(t, TKT(150000)), 1), qmul(lit, smooth_u(((DIVQ(cy, 4.5) - F.s[0]) * F.s[1]) >> 10)));
        case BG_outline: return RING_MID[i] < 0 ? BLACK : dim(along(c, (int32_t)(RING_U[i] + tph(t, TKT(70000))), 1), lit);
        case BG_fireflies: {
            q   b = 0;
            int best = -1;
            for (int j = 0; j < F.npt; j++) {
                q dx = cx - F.pt[j].x, dy = cy - F.pt[j].y, v = qmul(qexpn((((dx * dx + dy * dy) >> 10) * Q(1 / 0.7)) >> 10), F.pt[j].w);
                if (v > b) { b = v; best = j; }
            }
            return best < 0 ? BLACK : dim(pick(c, (uint32_t)best + 1), qmul(peak, SMOOTH(0.12, 0.6, b)));
        }
        case BG_rain: {
            q head = F.colv[cl];
            if (head < -20000) return BLACK;
            return dim(pick(c, cl), cy <= head ? qmul(peak, qclamp(ONE - (((head - cy) * F.s[0]) >> 10))) : 0);
        }
        case BG_rings: {
            q d = qhyp(qmul(cx - Q(7.5), Q(0.6)), cy - Q(2.5)), b = 0;
            for (int j = 0; j < F.n; j++) b = qmax(b, qclamp(ONE - DIVQ(qabs(d - F.s[j]), 1.3)));
            return dim(along(c, U16(d, 1.0 / 6) - (int32_t)tph(t, TKT(20000)), 1), qmul(lit, SMOOTH(0.2, 0.8, b)));
        }
        case BG_stripes: {
            q w = cx + qmul(cy, Q(1.2)), u = (q)((((uint32_t)U16(w, 1.0 / 6) - tph(t, TKT(9000))) & 0xFFFF) >> 6);
            return dim(along(c, U16(w, 1.0 / 20) - (int32_t)tph(t, TKT(30000)), 1), qmul(lit, smooth_u(((ONE - qabs(2 * u - ONE) - F.s[0]) * Q(1 / 0.4)) >> 10)));
        }
        case BG_edge:
            if (RING_MID[i] < 0) return BLACK;
            return dim(along(c, (int32_t)(RING_U[i] - tph(t, TKT(16000))), 1), qmul(peak, SMOOTH(0, 0.6, ringlight(i, F.s[0], F.s[1], F.s[2], ONE, 1))));
        case BG_equalizer: return dim(along(c, 65536 - U16(cy, 1 / 4.5), 0), qmul(lit, SMOOTH(0, 1, F.s[0] + qmul(Q(2.3), F.colv[cl]) - (Q(4.5) - cy))));
        case BG_spotlight: return dim(F.col0, qmul(peak, smooth_u(((qhyp(cx - F.pt[0].x, qmul(cy - F.pt[0].y, Q(1.3))) - F.s[0]) * F.s[1]) >> 10)));
        case BG_nebula: {
            q u = Q(0.5) + (qsin((uint32_t)RAD(cx, 0.45) + tph(t, TKR(3800))) >> 2) + (qsin((uint32_t)RAD(cy, 0.9) - tph(t, TKR(5100))) >> 2);
            q m = Q(0.5) + (qsin((uint32_t)(RAD(cx, 0.3) + RAD(cy, 0.7)) + tph(t, TKR(2900))) >> 1);
            return dim(along(c, u * 64 + (int32_t)tph(t, TKT(30000)), 1), qmul(lit, F.s[0] + qmul(ONE - F.s[0], m)));
        }
        case BG_flame: {
            q h = F.s[0] + qmul(Q(0.3), F.colv[cl]);
            for (int j = 0; j < 2; j++) {
                q dx = DIVQ(cx - F.pt[j].x, 1.5);
                if (F.pt[j].w) h += qmul(F.pt[j].w, qexpn((dx * dx) >> 10));
            }
            return dim(along(c, U16(Q(4.5) - cy, 1 / 4.5), 0), qmul(peak, SMOOTH(-0.4, 0.8, h - (Q(4.5) - cy))));
        }
        case BG_solid: return dim(along(c, U16(cx, 1.0 / 15), 0), lit);
        default: return BLACK;
    }
}

// ---------- key presses ----------
static void presses_begin(void) {
    for (int n = 0; n < L.np; n++) {
        const press_t *p = &L.p[n];
        pframe_t      *f = &F.pf[n];
        int32_t        age = (int32_t)(((F.now - p->t0) * S_PRESS_SPEED) / 10), a3 = age - 300;
        const keygeo_t *o = &KEY[p->i];
        uint8_t        fx = S_PRESS;
        f->on = fx < PR_none && age <= PRESS_MS[fx] && !(p->special != SP_NONE && SP_ON(p->special));
        if (!f->on) continue;
        f->age = age;
        q life = f->life = qclamp(ONE - (age * 1024) / PRESS_MS[fx]);
        f->c = turn_of(S_PRESS_COLORS, p->n);
        switch (fx) {
            case PR_shockwave: f->v[0] = AGE(age, 65); break;
            case PR_trace: f->v[0] = AGE(age, 140); break;
            case PR_vortex: f->v[0] = Q(1.2) + AGE(age, 180); f->v[1] = (age * 24274) >> 8; break;
            case PR_implode: f->v[0] = Q(4.8) - AGE(age, 70); f->v[1] = FADE(age - 336, 500); break;
            case PR_bounce: { q s = AGE(age, 28); f->v[0] = qabs(o->cx - s); f->v[1] = Q(15) - qabs(Q(15) - (o->cx + s)); break; }
            case PR_jump: f->v[0] = age < 130 ? AGE(age, 130) : FADE(age - 130, 650); f->v[1] = qmin(ONE, Q(0.45) + f->v[0]); break;
            case PR_ink: f->v[0] = qmul(Q(3), qsqrt(qmin(ONE, AGE(age, 350)))); f->v[1] = qpow(life, Q(0.7)); break;
            case PR_x: f->v[0] = AGE(age, 70); break;
            case PR_poptang: case PR_cross: case PR_row: case PR_column: f->v[0] = AGE(age, 42); f->v[1] = AGE(age, 95); f->v[2] = FADE(age, 1000); break;
            case PR_ripple: f->v[0] = AGE(age, 100); break;
            case PR_splash: for (int j = 0; j < 3; j++) { int32_t a = age - j * 160; f->v[j] = AGE(a, 120); f->v[3 + j] = a > 0 ? FADE(a, 1000) : 0; } break;
            case PR_raindrop:
                if (age < 300) f->v[0] = -Q(0.5) + ((o->cy + Q(0.5)) * age) / 300;
                else { f->v[0] = FADE(a3, 500); f->v[1] = AGE(a3, 220); f->v[2] = FADE(a3, 700); }
                break;
            case PR_starfall: f->v[0] = o->cy + AGE(age, 160); break;
            case PR_firework: f->v[0] = FADE(age, 350); f->v[1] = qmul(Q(3.6), ONE - qexpn((age * 1024) / 260)); f->v[2] = (q)rnd16(p->t0); break;
            case PR_glow: f->v[0] = qmul(life, qsqrt(life)); break;
            case PR_afterglow: f->v[0] = qmul(Q(0.45), qmul(life, life)); break;
            case PR_halo: f->v[0] = Q(0.9) + 2 * AGE(age, 1000); break;
            default: break;
        }
    }
}

// Lines that travel out of the pressed key: across its row, up (and down) its column.
static q lines(const pframe_t *f, const keygeo_t *k, const keygeo_t *o, int same, int across, int up, int down) {
    if (same) return f->v[2];
    if (across && k->y == o->y) return qmul(front(qabs(k->cx - o->cx), f->v[0], Q(1.0 / 14)), f->v[2]);
    if (same_col(k, o) && ((up && k->cy < o->cy) || (down && k->cy > o->cy))) return qmul(front(qabs(k->cy - o->cy), f->v[1], Q(1.0 / 5)), f->v[2]);
    return 0;
}
// How strongly press n lights key i (0..1). Below zero: darken the key by that much.
static q press_light(int n, uint8_t i) {
    const press_t  *p = &L.p[n];
    const pframe_t *f = &F.pf[n];
    const keygeo_t *k = &KEY[i], *o = &KEY[p->i];
    int32_t         age = f->age;
    q               life = f->life, dx = k->cx - o->cx, dy = k->cy - o->cy;
    int             same = i == p->i;
    switch (S_PRESS) {
        case PR_shockwave: {
            q d = qhyp(dx, dy), r = f->v[0], ring = qclamp(ONE - DIVQ(qabs(d - r), 0.8));
            return ring > 0 ? qmul(ring, life) : d < r ? -qmul(qmul(Q(0.85), qclamp(ONE - DIVQ(r - d, 3.5))), life) : 0;
        }
        case PR_trace: {
            const keygeo_t *from = &KEY[p->from < NKEYS ? p->from : p->i];
            if (from == o) return same ? life : 0;
            q vx = o->cx - from->cx, vy = o->cy - from->cy, kx = k->cx - from->cx, ky = k->cy - from->cy;
            q u = qclamp((((kx * vx + ky * vy) >> 10) * 1024) / ((vx * vx + vy * vy) >> 10));
            return qhyp(kx - qmul(u, vx), ky - qmul(u, vy)) < Q(0.62) && u <= f->v[0] ? qmul(life, Q(0.5) + u / 2) : 0;
        }
        case PR_vortex:
            if (same) return life;
            return qhyp(dx, dy) < f->v[0] && qcos(2 * (qatan2(dy, dx) - (uint32_t)f->v[1])) > Q(0.55) ? life : 0;
        case PR_implode: {
            q d = qhyp(dx, dy);
            if (f->v[0] > 0) return qclamp(ONE - DIVQ(qabs(d - f->v[0]), 0.8));
            return d < Q(1.3) ? (same ? f->v[1] : qmul(f->v[1], Q(0.6))) : 0;
        }
        case PR_bounce:
            if (k->y != o->y) return 0;
            return qmul(qmax(qclamp(ONE - DIVQ(qabs(k->cx - f->v[0]), 0.9)), qclamp(ONE - DIVQ(qabs(k->cx - f->v[1]), 0.9))), life);
        case PR_jump: {
            q u = DIVQ(dx, 1.8), h = qmul(qmul(Q(5.2), qexpn((u * u) >> 10)), f->v[0]);
            return Q(4.5) - k->cy < h - Q(0.2) ? f->v[1] : 0;
        }
        case PR_ink: return qhyp(dx, dy) <= qmul(f->v[0], Q(0.75) + (q)(rnd16(i + p->t0) >> 7)) ? f->v[1] : 0;
        case PR_x:
            if (same) return life;
            return qabs(qabs(dx) - qmul(qabs(dy), Q(1.15))) < Q(0.55) + 2 && qabs(dy) <= f->v[0] ? life : 0; // + 2: keys exactly on the edge count, as on the page
        case PR_poptang: return lines(f, k, o, same, 1, 1, 0);
        case PR_cross: return lines(f, k, o, same, 1, 1, 1);
        case PR_row: return lines(f, k, o, same, 1, 0, 0);
        case PR_column: return lines(f, k, o, same, 0, 1, 1);
        case PR_ripple: return qmul(qclamp(ONE - qabs(qhyp(dx, dy) - f->v[0])), life);
        case PR_splash: {
            q d = qhyp(dx, dy), b = 0;
            for (int j = 0; j < 3; j++) if (age > j * 160) b = qmax(b, qmul(qclamp(ONE - DIVQ(qabs(d - f->v[j]), 0.8)), f->v[3 + j]));
            return b;
        }
        case PR_raindrop:
            if (age < 300) return same_col(k, o) && k->cy <= o->cy ? qclamp(ONE - DIVQ(qabs(k->cy - f->v[0]), 0.8)) : 0;
            return same ? f->v[0] : qmul(qclamp(ONE - DIVQ(qabs(qhyp(dx, dy) - f->v[1]), 0.8)), f->v[2]);
        case PR_starfall:
            if (!same_col(k, o) || k->cy < o->cy) return 0;
            return k->cy <= f->v[0] + Q(0.3) ? qmul(qclamp(ONE - DIVQ(f->v[0] - k->cy, 1.8)), life) : 0;
        case PR_firework: {
            if (same) return f->v[0];
            q d = qhyp(dx, dy), c4 = qcos(4 * qatan2(dy, qmul(dx, Q(0.8))) + (uint32_t)f->v[2]);
            return d <= f->v[1] + Q(0.5) && qmul(c4, c4) > Q(0.35) ? qmul(qclamp(ONE - DIVQ(f->v[1] - d, 1.6)), life) : 0;
        }
        case PR_sparkle: {
            if (qhyp(dx, dy) > Q(3.2) || rnd16(i * 7u + p->t0) > 26214) return same ? life : 0;
            int32_t start = (int32_t)((rnd16(i + p->t0) * 500) >> 16);
            return age > start ? qsin((uint32_t)qclamp(((age - start) * 1024) / 500) * 32) : 0;
        }
        case PR_glow: { q d = qhyp(dx, dy); return d < Q(2.1) ? qmul(f->v[0], ONE - DIVQ(d, 2.6)) : 0; }
        case PR_afterglow: return same ? life : qhyp(dx, dy) < Q(1.7) ? f->v[0] : 0;
        case PR_halo: return qmul(qclamp(ONE - DIVQ(qabs(qhyp(dx, dy) - f->v[0]), 0.8)), life);
        default: return 0;
    }
}

// ---------- special keys and other one-off events ----------
static void events_begin(void) {
    F.dip = 0; F.batt_env = 0; F.pulse = 0;
    for (int n = 0; n < L.ne; n++) {
        const event_t *e = &L.e[n];
        eframe_t      *f = &F.ef[n];
        uint8_t        sp = EV_SPECIAL[e->id], fun = sp == SP_fun;
        int32_t        ms = EVENT_MS[e->id], age = (int32_t)(((F.now - e->t0) * (fun ? ONE : SP_RATE(sp))) >> 10);
        f->kind = 0;
        if (e->id == EV_claudeDone) { // a Claude session finished: four soft pulses
            int32_t a = (int32_t)(F.now - e->t0);
            if (SP_ON(sp) && a < ms)
                for (int p = 0; p < 4; p++) F.pulse = qmax(F.pulse, qsin((uint32_t)qclamp(((a - p * 440) * 1024) / 360) << 5));
            continue;
        }
        if (!SP_ON(sp) || age > ms) continue;
        f->age = age;
        f->life = qclamp(ONE - (age * 1024) / ms);
        if (e->id == EV_esc) { F.dip = qmax(F.dip, age < 250 ? AGE(age, 250) : ONE - AGE(age - 250, 650)); continue; }
        if (e->id == EV_battery) {
            F.batt_env = qmin(qclamp(AGE(age, 150)), qclamp(AGE(3000 - age, 300)));
            F.batt_n = (uint8_t)((e->arg + 5) / 10);
            F.batt_col = e->arg < 20 ? (rgb){255, 0, 0} : e->arg < 50 ? (rgb){255, 208, 0} : (rgb){60, 255, 110};
            continue;
        }
        f->kind = fun ? 1 : 2;
        f->c = e->id == EV_space ? turn_of(S_PRESS_COLORS, e->n) : SP_COLOR(sp);
        switch (e->id) {
            case EV_backspace: f->v[0] = Q(13) - AGE(age, 50); break;
            case EV_enter: f->v[0] = -Q(0.25) + AGE(age, 50); break;
            case EV_space: f->v[0] = AGE(age, 160); break;
            case EV_tab: f->v[0] = -ONE + AGE(age, 40); break;
            case EV_numbers: case EV_paste: case EV_bt: f->v[0] = AGE(age, 110); break;
            case EV_arrows: f->v[0] = e->arg < 2 ? (age * 20 * 1024) / ms : (age * 9728) / ms; break; // how far the point has flown
            case EV_copy: f->v[0] = AGE(age, 80); break;
            case EV_undo: f->v[0] = Q(10) - AGE(age, 70); break;
            case EV_save: f->v[0] = -ONE + AGE(age, 35); break;
            case EV_funEdge:
                f->v[0] = (age * RING_LEN) / ms + (e->i * RING_LEN) / NKEYS;
                f->v[1] = qmin(ONE, qmin(AGE(age, 250), AGE(ms - age, 350)));
                break;
            case EV_funDrop: {
                f->v[2] = KEY[e->i].cx; // where it lands: the bottom key of its column
                for (int j = 0; j < NKEYS; j++) if (KEY[j].y == 4 && same_col(&KEY[j], &KEY[e->i])) f->v[2] = KEY[j].cx;
                if (age < 750) f->v[0] = -Q(0.9) + (Q(5.4) * age) / 750;
                else { f->v[0] = AGE(age - 750, 170); f->v[1] = FADE(age - 750, 1150); }
                break;
            }
            case EV_funSweep: f->v[0] = e->arg ? Q(18) - (age * 21504) / ms : -Q(3) + (age * 21504) / ms; break;
            case EV_funRipple: f->v[0] = AGE(age, 165); break;
            case EV_funWave: f->v[0] = (age * 65536) / ms; f->v[1] = qmin(ONE, qmin(AGE(age, 300), AGE(ms - age, 400))); break;
            case EV_funRise: f->v[0] = e->arg ? -Q(1.5) + (age * 8192) / ms : Q(6.5) - (age * 8192) / ms; break;
            case EV_funCross: f->v[0] = AGE(age, 100); break;
            case EV_funFirework: { // a rocket climbs, then a ring of six sparks opens, sinks a little and fades
                q       top = e->arg ? Q(0.8) : Q(1.6);
                int32_t t = age - 650;
                f->v[0] = qmax(top, Q(5.6) - ((Q(5.6) - top) * age) / 650); // the rocket's height
                f->v[1] = t < 0 ? ONE : qclamp(ONE - AGE(t, 150));           // how much of the rocket is left
                f->v[4] = 0;
                if (t >= 0) {
                    f->v[2] = Q(0.4) + qmul(Q(3.6), ONE - qexpn(AGE(t, 500)));     // the ring's radius
                    f->v[3] = top + (Q(0.6) * t) / 2050;                            // its middle, sinking
                    f->v[4] = qmul(qmin(ONE, AGE(t, 120)), FADE(t, 2050)) | 1;      // how bright (never 0: 0 means no ring yet)
                }
                break;
            }
            case EV_funBloom: f->v[0] = Q(0.8) + qmul(Q(4.2), qclamp(AGE(age, 1000))); f->v[1] = qmin(ONE, qmin(AGE(age, 400), AGE(ms - age, 1200))); break;
            case EV_funStar: f->v[0] = -ONE + (age * 23552) / ms; break;
            default: break;
        }
    }
}
static q grow(q d, q r, q itail) { return d <= r ? qclamp(ONE - (((r - d) * itail) >> 10)) : qclamp(ONE - DIVQ(d - r, 1.5)); }
// How lit key i is for event n.
static q event_light(int n, uint8_t i) {
    const event_t  *e = &L.e[n];
    const eframe_t *f = &F.ef[n];
    const keygeo_t *k = &KEY[i], *o = &KEY[e->i < NKEYS ? e->i : 0];
    int32_t         age = f->age;
    q               life = f->life, cx = k->cx, cy = k->cy, a = f->v[0];
    switch (e->id) {
        case EV_backspace: { // a band two keys wide moving left from Backspace
            q back = cx - (a + Q(2));
            if (cx < a - Q(0.6)) return 0;
            return cx < a ? ONE - DIVQ(a - cx, 0.6) : back <= 0 ? ONE : qmul(qclamp(ONE - DIVQ(back, 3)), life);
        }
        case EV_enter: {
            q back = a - Q(2.25) - cx;
            if (cx > a + Q(0.6)) return 0;
            return cx > a ? ONE - DIVQ(cx - a, 0.6) : back <= 0 ? ONE : qmul(qclamp(ONE - DIVQ(back, 3)), life);
        }
        case EV_space: return qmul(qclamp(ONE - DIVQ(qabs(qhyp(DIVQ(cx - KEY[K_SPACE].cx, 1.6), cy - KEY[K_SPACE].cy) - a), 1.1)), life);
        case EV_tab: return k->y == 1 ? qmul(front(cx, a, Q(1.0 / 4)), life) : 0;
        case EV_numbers: return same_col(k, o) && cy >= o->cy ? qmul(front(cy - o->cy, a, Q(1.0 / 2)), life) : 0;
        case EV_arrows: { // an arrow shape flies across the board; arg 0 left, 1 right, 2 up, 3 down
            if (e->arg < 2) {
                q tip = e->arg ? -Q(2) + a : Q(17) - a, dy = qabs(cy - Q(2.5)), behind = e->arg ? tip - cx : cx - tip;
                return qabs(behind - qmul(dy, Q(1.1))) < Q(0.6) + 2 || (dy < Q(0.6) && behind > 0 && behind < Q(4.2)) ? ONE : 0;
            }
            q tip = e->arg == 3 ? -Q(2.5) + a : Q(7) - a, dx = qabs(cx - Q(7.5)), behind = e->arg == 3 ? tip - cy : cy - tip;
            return (dx < Q(4.6) && qabs(behind - DIVQ(dx, 1.7)) < Q(0.55) + 2) || (dx < Q(0.8) && behind > 0 && behind < Q(2.6)) ? ONE : 0;
        }
        case EV_copy: return qmul(qclamp(ONE - qabs(dist(k, &KEY[K_C]) - a)), life);
        case EV_paste: return qmul(front(cy, a, Q(1 / 1.5)), life);
        case EV_undo: return qmul(qclamp(ONE - qabs(dist(k, &KEY[K_Z]) - a)), life);
        case EV_save: return qmul(front(cx, a, Q(1.0 / 5)), life);
        case EV_funEdge: return qmul(ringlight(i, a, RING_LEN, Q(1.0 / 8), Q(1 / 2.5), 1), f->v[1]);
        case EV_funDrop:
            if (age < 750) return same_col(k, o) ? qclamp(ONE - DIVQ(qabs(cy - a), 0.9)) : 0;
            return qmul(qclamp(ONE - DIVQ(qabs(qhyp(cx - f->v[2], cy - Q(4.5)) - a), 1.1)), f->v[1]);
        case EV_funSweep: { q lean = qmul(cy - Q(2.5), Q(0.8)); return qclamp(ONE - qabs(e->arg ? cx + lean - a : cx - lean - a) / 2); }
        case EV_funRipple: return qmul(qclamp(ONE - DIVQ(qabs(qhyp(cx - o->cx, qmul(cy - o->cy, Q(1.3))) - a), 1.4)), life);
        case EV_funTwinkle: {
            if (rnd16(i * 7u + e->i) > 19660) return 0;
            q s = qsin((uint32_t)qclamp(((age - (int32_t)((rnd16(i + e->i * 3u) * 1500) >> 16)) * 1024) / 900) * 32);
            return qmul(s, qsqrt(s));
        }
        case EV_funWave: return qmul(qclamp(ONE - qabs(cy - (Q(2.5) + qmul(Q(1.8), qsin((uint32_t)RAD(cx, 0.55) - (uint32_t)a + e->i * (uint32_t)RADC(1)))))), f->v[1]);
        case EV_funRise: return qclamp(ONE - DIVQ(qabs(cy - a), 1.3));
        case EV_funCross: return qmul(qmax(k->y == o->y ? grow(qabs(cx - o->cx), a, Q(1.0 / 6)) : 0, same_col(k, o) ? grow(qabs(cy - o->cy), (a * 410) >> 10, Q(1.0 / 3)) : 0), life);
        case EV_funRain: {
            q b = 0;
            for (uint32_t j = 0; j < 5; j++) {
                int32_t t = age - (int32_t)j * 280;
                if (t > 0 && t < 1200 && qabs(cx - (Q(0.5) + (q)((rnd16(e->i + j * 13) * 14) >> 6))) < Q(0.6)) b = qmax(b, qclamp(ONE - DIVQ(qabs(cy - (-Q(0.5) + (6144 * t) / 1200)), 0.9)));
            }
            return b;
        }
        case EV_funFirework: {
            q dx = cx - o->cx, rocket = qabs(dx) < Q(0.7) ? qmul(qmul(Q(0.7), qclamp(ONE - DIVQ(qabs(cy - a), 0.9))), f->v[1]) : 0;
            if (!f->v[4]) return rocket;
            q dy = qmul(cy - f->v[3], Q(1.2)), spoke = qcos(3 * qatan2(dy, dx));
            q ring = qclamp(ONE - DIVQ(qabs(qhyp(dx, dy) - f->v[2]), 1.1));
            return qmax(rocket, qmul(qmul(ring, Q(0.4) + qmul(Q(0.6), qmul(spoke, spoke))), f->v[4]));
        }
        case EV_funBloom: return qmul(qclamp(ONE - (dist(k, o) * 1024) / a), f->v[1]);
        case EV_funStar: {
            q x = e->arg ? Q(15) - cx : cx, behind = a - x;
            return qmul(qclamp(ONE - DIVQ(qabs(cy - (Q(0.5) + x / 5)), 0.9)), behind >= 0 ? qclamp(ONE - behind / 6) : qclamp(ONE + behind));
        }
        case EV_bt: return i == e->i ? life : qmul(qclamp(ONE - qabs(dist(k, o) - a)), life);
        default: return 0;
    }
}

// ---------- everything together, for one key ----------
static rgb pixel(uint8_t i) {
    const keygeo_t *k = &KEY[i];
    uint8_t         fl = KEY_FLAGS[i];
    rgb             out = BLACK;
    if (L.plain) return bg_pixel(i);
    if (!L.off) {
        out = bg_pixel(i);
        // A Claude session is working: two lights with long tails lap the outer keys, right above the background
        // and under everything else.
        if (L.hold[H_claude] && SP_ON(SP_claude) && RING_MID[i] >= 0) {
            bool split = (L.assistant_mode & 3) == 3;
            bool blue = L.assistant_mode & 16;
            q light = ringlight(i, F.chead, split ? RING_LEN : RING_LEN / 2, Q(1.0 / 9), Q(1.0 / 3), -1);
            if (split) {
                q second = ringlight(i, F.chead + RING_LEN / 2, RING_LEN, Q(1.0 / 9), Q(1.0 / 3), -1);
                blue = second > light;
                light = qmax(light, second);
            }
            out = mix(out, dim(ASSISTANT_COLOR(blue), qpow(light, Q(1.5))), L.hold[H_claude]);
        }
        // Holding Cmd, Option or Ctrl recolors the board but keeps the background moving underneath.
        static const uint8_t holds[3][2] = {{H_cmd, SP_cmd}, {H_alt, SP_alt}, {H_ctrl, SP_ctrl}};
        for (int j = 0; j < 3; j++) {
            q h = L.hold[holds[j][0]];
            if (!h || !SP_ON(holds[j][1])) continue;
            q lum = (qmax(out.r, qmax(out.g, out.b)) * 1024) / 255;
            out = mix(out, dim(SP_COLOR(holds[j][1]), Q(0.3) + qmul(Q(0.7), F.lit > 0 ? qmin(ONE, (lum * 1024) / F.lit) : ONE)), h);
        }
        for (int n = 0; n < L.np; n++) {
            if (!F.pf[n].on) continue;
            q b = press_light(n, i);
            if (b > 0) out = cover(out, F.pf[n].c, b);
            else if (b < 0) out = dim(out, ONE + b);
        }
        for (int n = 0; n < L.ne; n++) // the quiet-time shows, each in its own color, shifting a little across the board
            if (F.ef[n].kind == 1) out = cover(out, hue(L.e[n].hue + (uint32_t)((k->cx * 546) >> 10)), event_light(n, i));
    }
    // Held FN1 or FN2: only the keys that do something stay lit. After FN2 + 6, 7, 9 or 0 the lights show instead.
    for (int id = 0; id < 2; id++) {
        q h = L.hold[id];
        if (!h || !SP_ON(id ? SP_fn2 : SP_fn1)) continue;
        rgb layer = col(id ? FN2_MAP[i] : FN1_MAP[i]);
        if (id) {
            if (i == K_9) layer = hue(tph(F.now, TKT(2880)));
            if (L.bt && i == K_1 + L.bt - 1) layer = WHITE;
            if (i == K_5) layer = SP_ON(SP_claude) ? SP_COLOR(SP_claude) : WHITE;
        }
        out = mix(out, layer, id && !(fl & 4) ? qmul(h, ONE - L.pick) : h);
    }
    if (!L.off) {
        if (L.hold[H_shift] && SP_ON(SP_shift)) {
            if (fl & 1) out = mix(out, SP_COLOR(SP_shift), L.hold[H_shift]);
            if (i >= K_1 && i <= K_0) out = mix(out, S_SHIFT2, L.hold[H_shift]);
        }
        if (L.speed && SP_ON(SP_speed)) { // typing heat
            out = mix(out, SP_COLOR(SP_speed), qmul(Q(0.6), L.speed));
            if (L.blaze) out = mix(out, dim(SP_COLOR(SP_speed), Q(0.8) + qmul(Q(0.2), qsin(tph(F.now, TKR(60))))), qmul(Q(0.95), L.blaze));
        }
        if (L.caps && SP_ON(SP_caps) && ((fl & 1) || i == K_CAPS)) out = SP_COLOR(SP_caps);
        for (int n = 0; n < L.ne; n++) // special keys always play in full, over everything above
            if (F.ef[n].kind == 2) out = cover(out, F.ef[n].c, event_light(n, i));
        if (F.pulse && (!(L.pulse_mode & 1) || (k->y >= 3) == !!(L.pulse_mode & 8)))
            out = cover(out, ASSISTANT_COLOR(L.pulse_mode & 8), F.pulse);
    }
    if (F.batt_env && i >= K_1 && i <= K_0) out = mix(out, i - K_1 < F.batt_n ? F.batt_col : (rgb){44, 44, 44}, F.batt_env); // the rest of the ten glow faintly
    if (L.off) return out;
    if (F.dip) out = dim(out, ONE - qmul(Q(0.95), qclamp(F.dip)));
    if (L.idle && SP_ON(SP_idle)) out = dim(out, ONE - L.idle);
    return out;
}

// ---------- time passing ----------
static uint32_t rnd_next(void) {
    L.rng ^= L.rng << 13; L.rng ^= L.rng >> 17; L.rng ^= L.rng << 5;
    return L.rng;
}
static void add_event(uint8_t id, uint8_t i, uint8_t arg, uint32_t now) {
    if (L.ne == MAXE) memmove(&L.e[0], &L.e[1], sizeof(event_t) * --L.ne);
    L.e[L.ne++] = (event_t){.t0 = now, .n = L.count, .hue = 0, .id = id, .i = i, .arg = arg};
}
static void add_press(uint8_t i, uint8_t special, uint32_t now) {
    if (L.np == MAXP) memmove(&L.p[0], &L.p[1], sizeof(press_t) * --L.np);
    L.count++;
    L.p[L.np++] = (press_t){.t0 = now, .n = L.count, .i = i, .from = L.last_key, .special = special};
    L.last_key = i;
}
static void typed(uint32_t now) {
    if (L.nt == MAXT) memmove(&L.typed[0], &L.typed[1], sizeof(uint32_t) * --L.nt);
    L.typed[L.nt++] = now;
    L.last_typed = now;
}
// One quiet-time light show. Every show plays once before any comes back, in a color away from the last one.
static void fun_show(uint32_t now) {
    if (!L.nbag) {
        for (uint8_t j = 0; j < NFUN; j++) L.bag[j] = j;
        for (uint8_t j = NFUN - 1; j > 0; j--) { uint8_t r = (uint8_t)(rnd_next() % (j + 1u)), x = L.bag[j]; L.bag[j] = L.bag[r]; L.bag[r] = x; }
        if (L.bag[NFUN - 1] == L.last_fun) { L.bag[NFUN - 1] = L.bag[0]; L.bag[0] = L.last_fun; }
        L.nbag = NFUN;
    }
    L.last_fun = L.bag[--L.nbag];
    L.fun_hue = (uint16_t)((L.fun_hue + 70 + rnd_next() % 220) % 360);
    add_event((uint8_t)(EV_funEdge + L.last_fun), (uint8_t)(rnd_next() % NKEYS), rnd_next() & 1, now);
    L.e[L.ne - 1].hue = (uint16_t)((L.fun_hue * 65536u) / 360);
}
static void step(uint32_t now, uint32_t dt) {
    for (int j = 0; j < 2; j++) // an FN key held 140 ms shows its keys, before the keyboard itself switches layer
        if ((L.fn_down & (1 << j)) && now - L.fn_at[j] >= 140) L.holding |= (uint8_t)(1 << j);
    for (int j = 0; j < H_COUNT; j++) L.hold[j] = qclamp(L.hold[j] + (L.holding & (1 << j) ? (q)(dt * 1024 / 70) : -(q)(dt * 1024 / 140)));
    if (!(L.holding & (1 << H_fn2)) && !L.hold[H_fn2]) L.picking = 0;
    if ((L.holding & (1 << H_claude)) && now - L.claude_since > 30u * 60 * 1000) L.holding &= (uint8_t)~(1 << H_claude); // a session that never said it finished
    L.pick = L.picking ? qclamp(L.pick + (q)(dt * 1024 / 120)) : 0;

    // Typing heat: warms up from 4 keys a second to fully red at 11, blazes past 13. Drops away when you stop.
    uint8_t keep = 0;
    for (uint8_t j = 0; j < L.nt; j++) if (now - L.typed[j] < 1500) L.typed[keep++] = L.typed[j];
    L.nt = keep;
    q rate = L.nt && now - L.typed[L.nt - 1] < 400 ? (L.nt * 2048) / 3 : 0, heat = qclamp((rate - Q(4)) / 7), blaze = qclamp((rate - Q(13)) / 4);
    L.speed += ((heat - L.speed) * qmin(ONE, (q)(dt * 1024 / (heat > L.speed ? 500 : 140)))) >> 10;
    L.blaze += ((blaze - L.blaze) * qmin(ONE, (q)(dt * 1024 / (blaze > L.blaze ? 400 : 120)))) >> 10;
    if (L.speed < 10 && !heat) L.speed = 0;
    if (L.blaze < 10 && !blaze) L.blaze = 0;

    uint32_t quiet = now - L.last_typed;
    if (quiet > 30000 && quiet < 900000 && (int32_t)(now - L.next_fun) >= 0 && SP_ON(SP_fun)) { // a small light show every 7 to 16 seconds
        fun_show(now);
        L.next_fun = now + 7000 + rnd_next() % 9000;
    }
    L.idle = qclamp(L.idle + (quiet > 900000 ? (q)(dt * 1024 / 2500) : -(q)(dt * 1024 / 250))); // asleep after 15 minutes

    keep = 0;
    for (uint8_t j = 0; j < L.np; j++) if (now - L.p[j].t0 < 9000) L.p[keep++] = L.p[j];
    L.np = keep;
    keep = 0;
    for (uint8_t j = 0; j < L.ne; j++) if (now - L.e[j].t0 < 2u * EVENT_MS[L.e[j].id]) L.e[keep++] = L.e[j];
    L.ne = keep;
}

// ---------- the outside ----------
// The numbers every key of this frame shares.
static void frame_begin(uint32_t now, uint32_t clock) {
    F.now = now;
    F.t = (uint32_t)(((uint64_t)clock * S_BG_SPEED) / 10);
    F.amount = (S_BG_AMOUNT * 1024 + 50) / 100;
    F.lit = (S_BG_LEVEL * 1024 + 50) / 100;
    F.peak = qmin(ONE, qmul(F.lit, Q(1.2)));
    F.bright = LEVELS[S_BRIGHT < 5 ? S_BRIGHT : 4];
    // The Claude light laps the outer keys every 2.2 seconds (Slow and Fast change it).
    static const uint32_t lap[4] = {TKT(2200 / 0.55), TKT(2200), TKT(2200 / 1.8), TKT(2200)};
    F.chead = -(q)((tph(clock, lap[(S[46 + SP_claude] >> 1) & 3]) * (uint32_t)RING_LEN) >> 16); // on the Mac's clock, so the page shows the lights at the same spot
    bg_begin();
    presses_begin();
    events_begin();
}
void lights_begin(uint32_t now, uint32_t clock) {
    uint32_t dt = now - F.now;
    step(now, dt > 500 ? 33 : dt);
    frame_begin(now, clock);
}
void lights_render(uint8_t first, uint8_t count, uint8_t (*out)[3]) {
    for (uint8_t n = 0; n < count && first + n < NKEYS; n++) {
        rgb c = pixel((uint8_t)(first + n));
        uint8_t v[3] = {c.r, c.g, c.b};
        for (int j = 0; j < 3; j++) { // the light chip has 64 levels: steps of 4
            uint32_t x = ((v[j] * F.bright + 40u) / 80u) * 4u;
            out[n][j] = (uint8_t)(x > 252 ? 252 : x);
        }
    }
}
void lights_plain(bool on) { L.plain = on; }

static bool valid(const uint8_t *b) {
    uint8_t x = 0x5a;
    for (int j = 0; j < SETUP_SIZE - 1; j++) x ^= b[j];
    return b[0] == SETUP_VERSION && x == b[SETUP_SIZE - 1] && b[2] < BG_COUNT && b[25] < PR_COUNT && b[6] <= 6 && b[27] <= 6 && b[3] && b[26];
}
static void seal(void) {
    uint8_t x = 0x5a;
    for (int j = 0; j < SETUP_SIZE - 1; j++) x ^= S[j];
    S[SETUP_SIZE - 1] = x;
    kc_for = 255;
}
bool lights_load(const uint8_t *blob) {
    if (!valid(blob)) return false;
    if (memcmp(S, blob, SETUP_SIZE)) L.dirty = 1;
    memcpy(S, blob, SETUP_SIZE);
    kc_for = 255;
    L.changed = 0;
    return true;
}
// Change a few bytes of the setup in use (the Mac sends them over Bluetooth). Refused if the result makes no sense.
bool lights_patch(uint8_t offset, const uint8_t *bytes, uint8_t count) {
    uint8_t t[SETUP_SIZE], x = 0x5a, changed = L.changed;
    if (offset + count > SETUP_SIZE - 1) return false;
    memcpy(t, S, SETUP_SIZE);
    memcpy(t + offset, bytes, count);
    for (int j = 0; j < SETUP_SIZE - 1; j++) x ^= t[j];
    t[SETUP_SIZE - 1] = x;
    bool ok = lights_load(t);
    L.changed = changed;
    return ok;
}
void lights_init(const uint8_t *saved) {
    memset(&L, 0, sizeof(L));
    L.last_key = 255; L.last_fun = 255; L.rng = 0x1234567u;
    memcpy(S, saved && valid(saved) ? saved : DEFAULT_SETUP, SETUP_SIZE);
    kc_for = 255;
}
const uint8_t *lights_setup(void) { return S; }
bool lights_take_dirty(void) { bool d = L.dirty; L.dirty = 0; return d; }
uint8_t lights_changed(void) { return L.changed; }
bool lights_off(void) { return L.off; }
void lights_set_off(bool off) { L.off = off; }
uint8_t lights_theme(void) {
    for (uint8_t j = 0; j < NTHEMES; j++) if (!memcmp(THEMES[j], S_BG_COLORS, 19)) return j;
    return 255;
}

static const uint8_t MOD_KEYS[7] = {K_LSHIFT, K_RSHIFT, K_CMD, K_LALT, K_RALT, K_LCTRL, K_RCTRL};
static const uint8_t MOD_HOLD[7] = {H_shift, H_shift, H_cmd, H_alt, H_alt, H_ctrl, H_ctrl};

// A key went down or up. tap: a tap of a hold-or-tap key (right Shift, FN1, FN2, right Ctrl, Caps).
// layer: 0 normal, 1 FN1, 2 FN2.
void lights_key(uint8_t led, bool down, bool tap, uint8_t layer, uint32_t now) {
    if (led >= NKEYS) return;
    L.last_typed = now; // any key keeps the lights awake
    if (!L.rng || L.rng == 0x1234567u) L.rng = now * 2654435761u + 1; // the first key press seeds the quiet-time shows
    for (int j = 0; j < 7; j++) {
        if (led != MOD_KEYS[j] || tap) continue;
        L.mods = down ? L.mods | (uint8_t)(1 << j) : L.mods & (uint8_t)~(1 << j);
        L.holding &= (uint8_t)~((1 << H_cmd) | (1 << H_shift) | (1 << H_alt) | (1 << H_ctrl));
        for (int m = 0; m < 7; m++) if (L.mods & (1 << m)) L.holding |= (uint8_t)(1 << MOD_HOLD[m]);
        return;
    }
    if (!down) return;
    if (!tap && (led == K_FN1 || led == K_FN2 || led == K_CAPS)) return; // held: the layer report covers it
    if (layer == 2 && (led == K_6 || led == K_7 || led == K_9 || led == K_0 || led == K_MINUS || led == K_EQUAL)) return; // these change the lights; the change is what you see
    if (layer) { typed(now); add_press(led, SP_NONE, now); return; }
    uint8_t arrow = !tap ? 255 : led == K_FN1 ? 0 : led == K_RCTRL ? 1 : led == K_RSHIFT ? 2 : led == K_FN2 ? 3 : 255; // left, right, up, down
    uint8_t once = led == K_BACKSPACE ? EV_backspace : led == K_ENTER ? EV_enter : led == K_SPACE ? EV_space : led == K_ESC ? EV_esc : led == K_TAB ? EV_tab : 255;
    uint8_t digit = led >= K_1 && led <= K_0, cmd = L.holding & (1 << H_cmd);
    uint8_t shortcut = !cmd ? 255 : led == K_C ? EV_copy : led == K_V ? EV_paste : led == K_Z ? EV_undo : led == K_S ? EV_save : 255;
    if (arrow != 255) add_event(EV_arrows, led, arrow, now);
    typed(now);
    if (shortcut != 255) add_event(shortcut, led, 0, now);
    else add_press(led, arrow != 255 ? SP_arrows : once != 255 ? EV_SPECIAL[once] : digit ? SP_numbers : SP_NONE, now);
    if (once != 255) add_event(once, led, 0, now);
    if (digit && !cmd) add_event(EV_numbers, led, 0, now);
}
void lights_fnkey(uint8_t led, bool down, uint32_t now) {
    int j = led == K_FN1 ? 0 : led == K_FN2 ? 1 : -1;
    if (j < 0) return;
    L.last_typed = now;
    if (down) { L.fn_down |= (uint8_t)(1 << j); L.fn_at[j] = now; }
    else { L.fn_down &= (uint8_t)~(1 << j); L.holding &= (uint8_t)~(1 << j); }
}
void lights_layers(uint8_t bits) {
    L.holding = (uint8_t)((L.holding & ~3) | ((bits >> 1) & 3));
    if (!(bits & 2)) L.fn_down &= (uint8_t)~1; // a layer that is off cannot be waiting to show
    if (!(bits & 4)) L.fn_down &= (uint8_t)~2;
}
void lights_caps(bool on) { L.caps = on; }
// A light show the Mac picked (so the page shows the very same one). The keyboard's own wait 5 minutes after it.
void lights_show(uint8_t event, uint8_t key, uint8_t value, uint16_t hue, uint32_t now) {
    if (event >= sizeof(EVENT_MS) / sizeof(EVENT_MS[0]) || key >= NKEYS) return;
    add_event(event, key, value, now);
    L.e[L.ne - 1].hue = hue;
    L.next_fun = now + 300000;
}
void lights_claude(uint8_t mode, uint32_t now) {
    L.assistant_mode = mode;
    if (mode & 1) L.holding |= (uint8_t)(1 << H_claude);
    else L.holding &= (uint8_t)~(1 << H_claude);
    L.claude_since = now;
    if (mode == 2 || (mode & 4)) {
        L.pulse_mode = mode;
        add_event(EV_claudeDone, 0, 0, now);
    }
}
void lights_light_key(uint8_t n, uint32_t now) {
    L.last_typed = now;
    if (n == 1 || n == 2 || n == 5 || n == 6) L.picking = 1; // from here until FN2 is let go the lights show, with 6 7 9 0 lit
    if (n == 2) { L.off = !L.off; return; }
    if (n == 7) { // the Claude light on or off
        S[46 + SP_claude] ^= 1;
        L.dirty = L.changed = 1;
        seal();
        return;
    }
    if (n == 5) S_BG = S_BG >= BG_COUNT - 2 ? 0 : (uint8_t)(S_BG + 1); // "Off" is last and not part of the round
    else if (n == 6) {
        S_PRESS = S_PRESS >= PR_COUNT - 2 ? 0 : (uint8_t)(S_PRESS + 1);
        add_press(K_H, SP_NONE, now); // play the new key-press effect once, from the middle
    } else if (n == 1) memcpy(S_BG_COLORS, THEMES[(uint8_t)(lights_theme() + 1) % NTHEMES], 19);
    else if (n == 4) { if (S_BRIGHT < 4) S_BRIGHT++; }
    else if (S_BRIGHT > 0) S_BRIGHT--;
    L.off = 0;
    L.dirty = L.changed = 1;
    seal();
}
void lights_battery(uint8_t percent, uint32_t now) {
    uint8_t keep = 0;
    for (uint8_t j = 0; j < L.ne; j++) if (L.e[j].id != EV_battery) L.e[keep++] = L.e[j];
    L.ne = keep;
    L.last_typed = now;
    if (percent == 255) return;
    L.battery = percent;
    add_event(EV_battery, 0, percent, now);
}
void lights_bt(uint8_t slot, uint32_t now) {
    L.bt = slot;
    L.last_typed = now;
    add_event(EV_bt, slot ? (uint8_t)(K_1 + slot - 1) : K_ESC, 0, now);
}
