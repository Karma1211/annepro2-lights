/* Tamer's Anne Pro 2 keymap: QMK default layout plus
 *  - the keyboard's own light engine (lights.c): the same backgrounds, key-press effects and special keys as the
 *    light page, drawn by the keyboard itself whenever no Mac is sending colors (Bluetooth, a charger, server off),
 *  - live mode: while the light page runs, it streams colors over USB raw HID and they show on the keys,
 *  - FN2 + 8 battery level on the number row,
 *  - FN2 + 1..4 Bluetooth switch without the stock rapid blink.
 * All of that is for the C18 board. The C15 has half the memory: it gets the layout and QMK's built-in light.
 *
 * Raw HID, 32-byte reports. The Mac side is studio/keyboard.mjs.
 *   Mac -> keyboard  [0x01, first LED, count (max 9), r, g, b, ...]   colors, not shown yet
 *                    [0x02, clock (4 bytes, ms), 1, claude]
 *                                                    show them: every changed row goes to the light chip at once.
 *                                                    claude = 1: a Claude session is working (the keyboard
 *                                                    keeps that light going if the Mac stops).
 *                                                    The clock lets the keyboard carry on from the same moment
 *                                                    of the background when the Mac stops.
 *                    [0x03]                          what is the battery level? (answered with 0x16)
 *                    [0x04, offset, count, bytes...] a piece of the setup (studio/onboard.js packs it)
 *                    [0x05, lights off]              the setup is complete: use it and store it
 *                    [0x06, clock (4 bytes), plain]  check: draw 8 frames with the keyboard's own engine at that
 *                                                    clock, answer how long they took (0x19) and the colors (0x1A)
 *                    [0x07, LED, down, tap, layer]   check: tell the light engine a key moved (nothing is typed)
 *                    [0x08, tenths of a second]      check: look as if the cable was pulled for that long (USB
 *                                                    shown as suspended, which is what parked the keyboard)
 *                    [0x09]                          check: ask the light chip for its status (shows in 0x1C)
 *                    [0x0C]                          check: how busy is the keyboard? (answered with 0x1C)
 *                    [0x0E, LED, down]               check: as if that key itself went down or up (it types!)
 *                    [0x0F, 8 bytes]                 check: send that keyboard report as it is, then the true one
 *                    [0x0A, key code, ms]            check: tap that key, held that long
 *                    [0x0B, device 0..4]             check: type over Bluetooth device 1..4, or the cable (0)
 *                    [0x7F, 'B', 'O', 'O', 'T']      go to flash mode (so flashing needs no ESC + replug)
 *   keyboard -> Mac  [0x10, layer bits]              when FN1 / FN2 change
 *                    [0x11, 1, battery percent]      on FN2 + 8 (255 = hide it again)
 *                    [0x11, 2, device 0..4]          on FN2 + 1..4 (Bluetooth) and FN2 + ESC (0 = USB)
 *                    [0x11, 3, 1..7]                 FN2 + 9, 0, -, = (next colors, on/off, dimmer, brighter),
 *                                                    FN2 + 7 (5: next background), FN2 + 6 (6: next key-press effect),
 *                                                    FN2 + 5 (7: Claude light on / off)
 *                    [0x12, LED, down, tap, layer]   every key press and release
 *                    [0x13, caps lock]               when Caps Lock changes
 *                    [0x14, device 0..4]             which device is active, sent when the Mac connects
 *                    [0x15, LED, down]               an FN key (FN1, FN2, Caps) the instant it moves, before
 *                                                    the 200 ms tap-or-hold wait, so the Mac can react sooner
 *                    [0x16, battery percent]         the answer to 0x03 (255 = could not read it)
 *                    [0x17, changed, background, key-press effect, brightness, lights off, color set,
 *                     own frames (2 bytes), Claude light on, how many quiet-time shows it knows]
 *                                                    sent when the Mac connects: what was changed with the FN2
 *                                                    keys while it was away (changed = 0: nothing), and how
 *                                                    many frames the keyboard has drawn by itself
 *                    [0x19, ms for 8 frames]  [0x1A, first LED, count, r, g, b, ...]   answers to 0x06
 *                    [0x1C, key scans in the last second (2 bytes), longest wait between two scans (ms),
 *                     messages over Bluetooth understood, not understood, Claude light showing, Caps Lock,
 *                     background, Claude light switched on, device 0..4, messages the light chip could not read
 *                     (0xEE: it has not answered 0x09 yet), light chip LEDs on]
 * Reports are only sent while the Mac is streaming colors. Only the rows whose colors changed are sent to the
 * light chip: constant traffic to that chip makes dim LEDs flicker.
 *
 * Battery reading: ADC code adapted from KazmirBO's annepro2 fork (GPL-2.0-or-later),
 * which follows the stock firmware: ADC channel 7 on PA7, HCLK/64, trimmed mean of 8 samples.
 *
 * This program is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License as published by the Free Software Foundation, either version 2 of the
 * License, or (at your option) any later version.
 */
#include QMK_KEYBOARD_H
#include <string.h>
#include "annepro2_ble.h"
#ifdef AP2_ONBOARD
#    include "raw_hid.h"
#    include "lights.h"
#    include "usb_main.h"
#endif

enum anne_pro_layers { BASE, FN1, FN2 };
enum custom_keycodes { BATT = SAFE_RANGE, NEXT_BG, NEXT_PRESS, CLAUDE_TOG };

// clang-format off
const uint16_t keymaps[][MATRIX_ROWS][MATRIX_COLS] = {
 [BASE] = LAYOUT_60_ansi(
    KC_ESC,           KC_1,    KC_2,    KC_3, KC_4, KC_5, KC_6,   KC_7, KC_8, KC_9,    KC_0,             KC_MINS,          KC_EQL,        KC_BSPC,
    KC_TAB,           KC_Q,    KC_W,    KC_E, KC_R, KC_T, KC_Y,   KC_U, KC_I, KC_O,    KC_P,             KC_LBRC,          KC_RBRC,       KC_BSLS,
    LT(FN1, KC_CAPS), KC_A,    KC_S,    KC_D, KC_F, KC_G, KC_H,   KC_J, KC_K, KC_L,    KC_SCLN,          KC_QUOT,          KC_ENT,
    KC_LSFT,                   KC_Z,    KC_X, KC_C, KC_V, KC_B,   KC_N, KC_M, KC_COMM, KC_DOT,           KC_SLSH,          RSFT_T(KC_UP),
    KC_LCTL,          KC_LGUI, KC_LALT,                   KC_SPC,             KC_RALT, LT(FN1, KC_LEFT), LT(FN2, KC_DOWN), RCTL_T(KC_RGHT)
 ),
 [FN1] = LAYOUT_60_ansi(
    KC_GRV,  KC_F1,   KC_F2,   KC_F3,   KC_F4,   KC_F5,   KC_F6,   KC_F7,   KC_F8,   KC_F9,   KC_F10,  KC_F11,  KC_F12,  KC_DEL,
    _______, _______, KC_UP,   _______, _______, _______, _______, _______, _______, _______, KC_PSCR, KC_HOME, KC_END,  _______,
    _______, KC_LEFT, KC_DOWN, KC_RGHT, _______, _______, _______, _______, _______, _______, KC_PGUP, KC_PGDN, _______,
    _______,          KC_VOLU, KC_VOLD, KC_MUTE, _______, _______, _______, _______, _______, KC_INS,  KC_DEL,  _______,
    _______, _______, _______,                            _______,                   _______, _______, MO(FN2), _______
 ),
 [FN2] = LAYOUT_60_ansi(
    KC_AP2_USB, KC_AP2_BT1, KC_AP2_BT2, KC_AP2_BT3, KC_AP2_BT4, CLAUDE_TOG, NEXT_PRESS, NEXT_BG, BATT,    KC_AP_RGB_MOD, KC_AP_RGB_TOG, KC_AP_RGB_VAD, KC_AP_RGB_VAI, _______,
    _______, _______,    KC_UP,      _______,    _______,    _______, _______, _______, _______, _______,       KC_PSCR,       KC_HOME,       KC_END,        _______,
    _______, KC_LEFT,    KC_DOWN,    KC_RGHT,    _______,    _______, _______, _______, _______, _______,       KC_PGUP,       KC_PGDN,       _______,
    _______,             _______,    _______,    _______,    _______, _______, _______, _______, _______,       KC_INS,        KC_DEL,        _______,
    _______, _______,    _______,                                     _______,                   _______,       _______,       _______,       _______
 ),
};
// clang-format on

static uint8_t bt_slot; // 0 = USB, 1..4 = Bluetooth device

#ifdef AP2_ONBOARD
// ---------- battery (C18) ----------
#    define ADC_REG(off) (*(volatile uint32_t *)(0x40010000u + (off)))
#    define ADC_CR ADC_REG(0x000)
#    define ADC_LST0 ADC_REG(0x004)
#    define ADC_DR0 ADC_REG(0x030)
#    define ADC_TCR ADC_REG(0x070)
#    define ADC_TSR ADC_REG(0x074)
#    define ADC_IER ADC_REG(0x080)
#    define ADC_ISR ADC_REG(0x088)
#    define ADC_ICLR ADC_REG(0x08C)
#    define ADC_EOC (1u << 0)

static void battery_init(void) {
    CKCU->APBCFGR = (CKCU->APBCFGR & ~CKCU_APBCFGR_ADCDIV_MASK) | (6u << 16); // ADC clock HCLK / 64
    CKCU->APBCCR1 |= CKCU_APBCCR1_ADCEN;
    palSetPadMode(IOPORTA, 7, PAL_MODE_INPUT_ANALOG);
    ADC_CR   = ADC_CR & (1u << 7);
    ADC_LST0 = (ADC_LST0 & ~0x1Fu) | 7; // channel 7
    ADC_TCR  = 1;
    ADC_TSR  = 0x10;
    ADC_IER |= ADC_EOC;
    ADC_CR |= (1u << 7);
}

static bool convert(uint16_t *v) {
    ADC_ICLR = ADC_EOC;
    ADC_TSR |= 1u; // software start
    for (uint32_t i = 0; i < 8000; i++) {
        if (ADC_ISR & ADC_EOC) {
            *v       = ADC_DR0 & 0x0FFF;
            ADC_ICLR = ADC_EOC;
            return true;
        }
    }
    return false;
}

// Battery percent, the same curve the Bluetooth chip uses. 255 if the reading failed.
static uint8_t battery_percent(void) {
    uint32_t sum = 0;
    uint16_t lo = 0xFFFF, hi = 0;
    for (uint8_t i = 0; i < 8; i++) {
        uint16_t v;
        if (!convert(&v)) return 255;
        sum += v;
        lo = MIN(lo, v);
        hi = MAX(hi, v);
    }
    uint32_t mv = ((sum - lo - hi) / 6) * 6200u / 4095u;
    static const struct { uint16_t start; uint8_t width, base; } curve[] = {
        {4150, 0, 100}, {4000, 150, 90}, {3900, 100, 80}, {3800, 100, 70}, {3750, 50, 60},
        {3700, 50, 50}, {3650, 50, 40}, {3600, 50, 30}, {3500, 100, 20}, {3400, 100, 10}};
    for (uint8_t i = 0; i < sizeof(curve) / sizeof(curve[0]); i++) {
        if (mv < curve[i].start) continue;
        return curve[i].width ? curve[i].base + (mv - curve[i].start) * 10 / curve[i].width : curve[i].base;
    }
    return 0;
}


static uint8_t  batt_level = 255;
static uint32_t batt_timer;

// ---------- the lights ----------
static uint8_t  shown[NKEYS][3]; // the colors the light chip was given
static uint8_t  next[NKEYS][3];  // the frame the keyboard itself is drawing
static uint8_t  dirty_rows;      // rows whose colors changed and still have to go to the light chip
static bool     mac_on;          // the Mac is sending the colors
static bool     show_now;        // the Mac finished a frame
static uint32_t mac_timer;       // its last color message
static uint32_t clock_off;       // the Mac's clock minus ours
static uint32_t clock_goal;      // what it should be (a correction over Bluetooth is eased in, a jump shows)
static uint32_t frame_at;        // when the keyboard started its last own frame
static uint8_t  draw_at = NKEYS; // the next key of that frame (NKEYS: no frame in progress)
static bool     leds_on = true;  // the light chip's power to the LEDs
static uint32_t again_at;        // the LEDs were just switched on: send every row once more a moment later
static uint32_t lit_at;          // the last time any key was lit
static uint8_t  setup_in[SETUP_SIZE];
static bool     save_due;
static uint32_t save_at;
static uint16_t own_frames;      // frames the keyboard has drawn by itself
static uint32_t pretend_until;   // check 0x08: USB is shown as suspended until then
static uint32_t woke_at;         // the last try to wake a sleeping Mac
static uint32_t bt_at;           // when a Bluetooth device key went down
static bool     caps_down;       // a tapped Caps Lock is still being held down for the computer
static uint32_t caps_at;         // since when
static bool     caps_guess, caps_guessing; // the Caps Lock light that tap should give, shown until the computer answers
static uint8_t  mac_claude;      // the Mac says a Claude session is working
static bool     claude_live;     // the keyboard itself is showing the Claude light
static uint32_t claude_at;       // when the Mac last confirmed it
static uint16_t scans, scans_last; // key scans this second and in the one before
static uint8_t  wait_worst, wait_last;
static uint32_t scan_at, second_at;
#    define ALL_ROWS ((1 << NUM_ROW) - 1)

// ---------- the Bluetooth chip, and the Mac's slow line through it ----------
// The chip talks in messages: 7b, two address bytes, 0, payload length, 0, 0, 7d, payload.
// Payload 20 07 x: the Mac wrote the lock lights, x is the Caps Lock bit. Every write arrives, changed or not,
// about 30 a second, so the Mac uses that bit as a slow line to the keyboard (studio/tools/kblink.c sends).
//   A write after a second of quiet is Caps Lock itself. Writes that follow within a second are a run: their bits
//   are searched for a7, then a byte of type (3 bits) and data length (5 bits), the data and a crc8 of all that:
//     type 1, s            Claude: s = 0 not working, 1 working (repeated every 45 s), 2 just finished; 3 both assistants working
//     type 2, offset b...  new bytes for the setup, from that offset
//     type 3, off          lights switched off (1) or on (0)
//     type 4, c0 c1 c2 c3  the Mac's clock, so the background keeps the page's time
//     type 5, event, key, value, hue (2 bytes)   play that light show now (the keyboard then holds back its own)
//   When a run ends, its last write is the true Caps Lock again (the sender sees to that).
// (The chip also reports other things, such as 01 03 x after it starts. The board's own code took the last byte
// of anything for Caps Lock, which lit it for no reason.)
static uint8_t  ble_msg[11], ble_n;
static uint32_t ble_at;
static uint8_t  link_buf[20], link_reg, link_run, link_last, link_ok, link_bad;
static uint16_t link_bits; // bits of the message taken so far (0: a7 not seen yet)
static bool     link_done;
static uint32_t link_at;

static void claude(uint8_t mode, uint32_t now) {
    claude_live = mode & 1;
    claude_at   = now;
    lights_claude(mode, now);
}
static void lock_write(uint8_t v) {
    uint32_t now = timer_read32();
    if (!link_run || timer_elapsed32(link_at) >= 1000) { // on its own so far: Caps Lock itself
        link_run = link_reg = 0;
        link_bits = 0;
        link_done = false;
        ble_capslock.caps_lock = v;
        if (bt_slot && !caps_down) caps_guessing = false;
    }
    link_at   = now;
    link_last = v;
    if (link_run < 255) link_run++;
    if (link_done) return;
    if (!link_bits) { // looking for a7
        link_reg = (uint8_t)((link_reg << 1) | v);
        if (link_reg == 0xA7) {
            link_buf[0] = 0xA7;
            link_bits   = 8;
        }
        return;
    }
    link_buf[link_bits >> 3] = (uint8_t)((link_buf[link_bits >> 3] << 1) | v);
    link_bits++;
    uint8_t len = link_buf[1] & 31, total = (uint8_t)(len + 3), crc = 0, *d = &link_buf[2];
    if (link_bits < 16 || (link_bits & 7) || (link_bits >> 3) < total) {
        if (link_bits >= 16 && total > sizeof(link_buf)) link_done = true, link_bad++;
        return;
    }
    link_done = true;
    for (uint8_t j = 0; j + 1 < total; j++) {
        crc ^= link_buf[j];
        for (uint8_t k = 0; k < 8; k++) crc = crc & 0x80 ? (uint8_t)((crc << 1) ^ 7) : (uint8_t)(crc << 1);
    }
    if (crc != link_buf[total - 1]) {
        link_bad++;
        return;
    }
    link_ok++;
    switch (link_buf[1] >> 5) {
        case 1: if (len == 1) claude(d[0], now); break;
        case 2: if (len > 1) lights_patch(d[0], d + 1, len - 1); break;
        case 5: if (len == 5) lights_show(d[0], d[1], d[2], (uint16_t)(d[3] << 8 | d[4]), now); break;
        case 3: if (len == 1) lights_set_off(d[0]); break;
        case 4: if (len == 4) clock_goal = ((uint32_t)d[0] | (uint32_t)d[1] << 8 | (uint32_t)d[2] << 16 | (uint32_t)d[3] << 24) - now; break;
    }
}
void ap2_ble_byte(uint8_t b) {
    if (ble_n && timer_elapsed32(ble_at) > 20) ble_n = 0; // half a message: start over
    ble_at = timer_read32();
    if (!ble_n && b != 0x7b) return;
    if (ble_n < sizeof(ble_msg)) ble_msg[ble_n] = b;
    ble_n++;
    if (ble_n == 8 && b != 0x7d) ble_n = 0;
    if (ble_n < 8 || ble_n < 8 + ble_msg[4]) return;
    if (ble_n == 11 && ble_msg[8] == 0x20 && ble_msg[9] == 0x07) lock_write(ble_msg[10] & 1);
    ble_n = 0;
}

// A message to the Mac over the cable. Not raw_hid_send: that goes nowhere while the keys are typed over Bluetooth.
static void usb_send(uint8_t *msg) { send_report(USB_ENDPOINT_IN_RAW, msg, 32); }
// One byte to the Mac over Bluetooth. A keyboard report is modifier bits, a spare byte and six keys; computers never
// read the spare byte as a key, and the courier on the Mac (studio/tools/kblink.c) reads it. So the byte rides in a
// copy of the keys as they are. (A report starting with 1, "too many keys", was tried first: a Mac does not ignore
// the rest of it, it would have typed the bytes.)
static void spare(uint8_t byte) {
    report_keyboard_t r = *keyboard_report;
    r.reserved = byte;
    host_keyboard_send(&r);
}
// Tell the Mac something happened. Over the cable: a message of five bytes. Over Bluetooth only what the Mac cannot
// work out from the keys it sees, packed into one or two spare bytes (1ttt xxxx, then 01dd dddd if there is more):
//   t 1  an FN key went down or up at once      x = key (0 Caps, 1 FN1, 2 FN2) * 2 + down
//   t 2  the layers                             x = layer bits
//   t 3  a light key (FN2 + 9 0 - = 7 6 5)      x = 1..7
//   t 4  typing switched to device              x = 0..4
//   t 5  battery level shown                    x = percent / 64 (15: hidden again), d = percent % 64
//   t 6  a key pressed while FN is held         x = down + 2 * tap + 4 * (layer - 1), d = LED
static void report(uint8_t a, uint8_t b, uint8_t c, uint8_t d, uint8_t e) {
    if (mac_on) {
        uint8_t msg[32] = {a, b, c, d, e};
        usb_send(msg);
    } else if (!bt_slot) {
    } else if (a == 0x15) spare(0x90 | (b == K_CAPS ? 0 : b == K_FN1 ? 2 : 4) | c);
    else if (a == 0x10) spare(0xA0 | (b & 15));
    else if (a == 0x11 && b == 3) spare(0xB0 | c);
    else if (a == 0x11 && b == 2) spare(0xC0 | c);
    else if (a == 0x11 && b == 1) {
        spare(0xD0 | (c == 255 ? 15 : c >> 6));
        if (c != 255) spare(0x40 | (c & 63));
    } else if (a == 0x12 && e) {
        spare(0xE0 | c | d << 1 | (e - 1) << 2);
        spare(0x40 | b);
    }
}
static void put(uint8_t i, const uint8_t *c) {
    led_colors[LED_POS[i]] = (ap2_led_t){.p = {.blue = c[2], .green = c[1], .red = c[0], .alpha = 0xFF}};
}
// Send the changed rows to the light chip. wait = false: only what fits in the line's queue right now,
// so typing never waits for the lights.
static void push_rows(bool wait) {
    for (uint8_t row = 0; row < NUM_ROW; row++) {
        if (!(dirty_rows & (1 << row))) continue;
        if (!wait) {
            chSysLock();
            size_t room = oqGetEmptyI(&SD0.oqueue);
            chSysUnlock();
            if (room < 64) return;
        }
        ap2_led_colors_set_row(row);
        dirty_rows &= ~(1 << row);
    }
}
static void leds(bool on) {
    if (on == leds_on) return;
    leds_on = on;
    if (on) {
        ap2_led_enable();
        dirty_rows = ALL_ROWS;
        again_at   = timer_read32() | 1;
    } else {
        ap2_led_disable();
    }
}

static void light_key(uint8_t n);
void raw_hid_receive(uint8_t *data, uint8_t length) {
    uint32_t now = timer_read32();
    if (length < 6) return;
    switch (data[0]) {
        case 0x7F:
            if (memcmp(&data[1], "BOOT", 4) == 0) bootloader_jump();
            return;
        case 0x02:
            show_now = true;
            if (data[5] == 1) clock_off = clock_goal = ((uint32_t)data[1] | (uint32_t)data[2] << 8 | (uint32_t)data[3] << 16 | (uint32_t)data[4] << 24) - now;
            mac_claude = data[6];
            return;
        case 0x03: report(0x16, battery_percent(), 0, 0, 0); return;
        case 0x04:
            if (data[2] <= length - 3 && data[1] + data[2] <= SETUP_SIZE) memcpy(&setup_in[data[1]], &data[3], data[2]);
            return;
        case 0x05:
            lights_load(setup_in);
            lights_set_off(data[1]);
            return;
        case 0x06: { // draw with the keyboard's own engine and send the result back
            uint32_t clock = (uint32_t)data[1] | (uint32_t)data[2] << 8 | (uint32_t)data[3] << 16 | (uint32_t)data[4] << 24;
            lights_plain(data[5]);
            for (uint8_t n = 0; n < 8; n++) {
                lights_begin(now, clock);
                lights_render(0, NKEYS, next);
            }
            lights_plain(false);
            report(0x19, (uint8_t)timer_elapsed32(now), 0, 0, 0);
            for (uint8_t first = 0; first < NKEYS; first += 9) {
                uint8_t msg[32] = {0x1A, first, MIN(9, NKEYS - first)};
                memcpy(&msg[3], next[first], msg[2] * 3);
                usb_send(msg);
            }
            return;
        }
        case 0x07: lights_key(data[1], data[2], data[3], data[4], now); return;
        case 0x08:
            if (USB_DRIVER.state == USB_ACTIVE && data[1]) {
                pretend_until    = (now + data[1] * 100u) | 1;
                USB_DRIVER.state = USB_SUSPENDED;
            }
            return;
        case 0x09: // ask the light chip how it is (the answer shows in 0x0C a moment later)
            ap2_led_status.errors = 0xEE;
            ap2_led_enable(); // "LEDs on" again: the light chip answers that with its status
            return;
        case 0x0C: {
            uint8_t msg[32] = {0x1C, (uint8_t)scans_last, (uint8_t)(scans_last >> 8), wait_last, link_ok, link_bad, claude_live, ble_capslock.caps_lock, lights_setup()[2], lights_setup()[46 + SP_claude] & 1, bt_slot, ap2_led_status.errors, ap2_led_status.matrix_enabled};
            usb_send(msg);
            return;
        }
        case 0x0E: // as if that key itself went down or up
            for (uint8_t p = 0; p < MATRIX_ROWS * NUM_COLUMN; p++)
                if (POS_LED[p] == data[1]) action_exec(MAKE_KEYEVENT(p / NUM_COLUMN, p % NUM_COLUMN, data[2]));
            return;
        case 0x0F: // one keyboard report as it is, then the true one again
            host_keyboard_send((report_keyboard_t *)&data[1]);
            host_keyboard_send(keyboard_report);
            return;
        case 0x01: break;
        default: return;
    }
    uint8_t first = data[1], count = data[2];
    for (uint8_t j = 0; j < count && first + j < NKEYS && 5 + j * 3 < length; j++) {
        uint8_t i = first + j;
        if (memcmp(shown[i], &data[3 + j * 3], 3) == 0) continue;
        memcpy(shown[i], &data[3 + j * 3], 3);
        dirty_rows |= 1 << (LED_POS[i] / NUM_COLUMN);
    }
    mac_timer = now;
    leds(true); // in case the Mac slept and the lights were cut
    if (!mac_on) { // the Mac just connected: its colors take over, and it hears where things stand
        mac_on   = true;
        draw_at  = NKEYS;
        show_now = true;
        dirty_rows = ALL_ROWS;
        report(0x13, host_keyboard_led_state().caps_lock, 0, 0, 0);
        report(0x10, (uint8_t)layer_state, 0, 0, 0);
        report(0x14, bt_slot, 0, 0, 0);
        const uint8_t *s      = lights_setup();
        uint8_t        msg[32] = {0x17, lights_changed(), s[2], s[25], s[1], lights_off(), lights_theme(), (uint8_t)own_frames, (uint8_t)(own_frames >> 8), s[46 + SP_claude] & 1, NFUN, 2};
        usb_send(msg);
    }
}

// The keyboard's own frame, about 30 a second, drawn a few keys at a time so typing never waits for it.
static void own_frame(uint32_t now) {
    if (draw_at >= NKEYS) {
        if (timer_elapsed32(frame_at) < 33) return;
        frame_at = now;
        int32_t late = (int32_t)(clock_goal - clock_off);
        clock_off += late > 3000 || late < -3000 ? late : late > 2 ? 2 : late < -2 ? -2 : late;
        // Caps Lock: what the computer says. After a tap, what that tap should give, until the computer has
        // answered (2.5 seconds at most; over Bluetooth the answer can take a second or two).
        if (caps_guessing && timer_elapsed32(caps_at) >= 2500) caps_guessing = false;
        lights_caps(caps_guessing ? caps_guess : bt_slot ? ble_capslock.caps_lock : host_keyboard_led_state().caps_lock);
        lights_begin(now, now + clock_off);
        draw_at = 0;
    }
    uint8_t n = MIN(12, NKEYS - draw_at);
    lights_render(draw_at, n, &next[draw_at]);
    draw_at += n;
    if (draw_at < NKEYS) return;
    own_frames++;
    bool lit = false;
    for (uint8_t i = 0; i < NKEYS; i++) { // the whole frame at once, so a wipe moves as one band
        if (next[i][0] | next[i][1] | next[i][2]) lit = true;
        if (memcmp(shown[i], next[i], 3) == 0) continue;
        memcpy(shown[i], next[i], 3);
        put(i, next[i]);
        dirty_rows |= 1 << (LED_POS[i] / NUM_COLUMN);
    }
    if (lit) {
        lit_at = now;
        leds(true);
    } else if (leds_on && timer_elapsed32(lit_at) > 3000 && !dirty_rows) {
        leds(false); // dark for 3 seconds (asleep, or switched off): cut the power to the LEDs, it saves the battery
    }
}

// QMK normally parks the whole keyboard while USB is suspended (the computer sleeps). A pulled cable looks exactly
// the same to the chip, so on battery there were no lights and no typing. rules.mk switches the parking off, and
// the keyboard carries on by itself in both cases. (The two cannot be told apart: macOS asks to be woken by a key
// all the time, not only before it sleeps.) What is kept of the parking: a key wakes a sleeping Mac.
static void key_wakes(uint32_t now) {
    if (USB_DRIVER.state != USB_SUSPENDED || bt_slot || pretend_until) return; // typing over Bluetooth: leave USB alone
    if (!(USB_DRIVER.status & 2U) || timer_elapsed32(woke_at) < 1000) return;   // bit 1: the Mac asked to be woken
    woke_at = now;
    usbWakeupHost(&USB_DRIVER);
}

// After reading each row of keys QMK waits "30 microseconds", which on this chip really is a whole 1 ms tick: five
// rows, 5 ms a scan, and the lights could only be drawn that often, a few keys at a time (it stuttered). While the
// LEDs are lit the wait is a short spin instead: the keys are read over a thousand times a second and every frame
// comes on time. With the LEDs dark it is the tick again, so the chip sleeps and the battery lasts.
void matrix_output_unselect_delay(uint8_t line, bool key_pressed) {
    if (!leds_on) {
        wait_us(30);
        return;
    }
    for (volatile uint16_t i = 0; i < 400; i++) {}
}

void housekeeping_task_user(void) {
    uint32_t now = timer_read32();
    if (pretend_until && timer_expired32(now, pretend_until)) { // check 0x08 is over
        if (USB_DRIVER.state == USB_SUSPENDED) USB_DRIVER.state = USB_ACTIVE;
        pretend_until = 0;
    }
    // How often the keys are looked at: the count each second and the longest wait between two looks.
    scans++;
    if (timer_elapsed32(scan_at) > wait_worst) wait_worst = (uint8_t)MIN(255, timer_elapsed32(scan_at));
    scan_at = now;
    if (timer_elapsed32(second_at) >= 1000) {
        second_at  = now;
        scans_last = scans;
        wait_last  = wait_worst;
        scans = wait_worst = 0;
    }
    // The light chip answers "LEDs on" with its status, and while it sends that it can miss a row coming in. A row
    // that does not change again would then stay as it was (dark), so all rows go out once more shortly after.
    if (again_at && timer_elapsed32(again_at) > 150) {
        again_at   = 0;
        dirty_rows = ALL_ROWS;
        show_now   = true;
    }
    if (caps_down && timer_elapsed32(caps_at) >= 200) {
        caps_down = false;
        unregister_code(KC_CAPS);
    }
    if (link_run > 1 && timer_elapsed32(link_at) >= 1000) { // a run of writes is over: its last one is the true Caps Lock
        if (link_bits && !link_done) link_bad++;
        ble_capslock.caps_lock = link_last;
        link_run               = 0;
        if (bt_slot) caps_guessing = false;
    }
    // The Mac stopped, or the cable is out: the keyboard carries on by itself, Claude light included.
    if (mac_on && (USB_DRIVER.state == USB_SUSPENDED || timer_elapsed32(mac_timer) > 1500)) {
        mac_on = false;
        claude(mac_claude, now);
    }
    // The Mac repeats "Claude is working" every 45 seconds over Bluetooth. Silence for 100: it went away.
    if (claude_live && timer_elapsed32(claude_at) > 100000) claude(0, now);
    if (mac_on) {
        if (show_now) { // a finished frame from the Mac: all its changed rows together
            show_now = false;
            for (uint8_t i = 0; i < NKEYS; i++)
                if (dirty_rows & (1 << (LED_POS[i] / NUM_COLUMN))) put(i, shown[i]);
            push_rows(true);
        }
    } else {
        own_frame(now);
        if (leds_on) push_rows(false);
    }
    if (lights_take_dirty()) { // a changed setup is stored once it has been left alone for 3 seconds
        save_due = true;
        save_at  = now;
    }
    if (save_due && timer_elapsed32(save_at) > 3000) {
        save_due = false;
        eeconfig_update_user_datablock(lights_setup(), 0, SETUP_SIZE);
    }
}

layer_state_t layer_state_set_user(layer_state_t state) {
    report(0x10, (uint8_t)state, 0, 0, 0);
    lights_layers((uint8_t)state);
    return state;
}

bool led_update_user(led_t led_state) {
    report(0x13, led_state.caps_lock, 0, 0, 0);
    if (!bt_slot) caps_guessing = false;
    return true;
}

void keyboard_post_init_user(void) {
    uint8_t saved[SETUP_SIZE];
    battery_init();
    ap2_led_set_manual_control(1); // the light chip shows the colors it is given, nothing of its own
    ap2_led_enable();
    again_at = timer_read32() | 1;
    eeconfig_read_user_datablock(saved, 0, SETUP_SIZE);
    lights_init(saved);
    dirty_rows = ALL_ROWS;
}

// FN2 + 9, 0, -, =, 7, 6: the Mac changes the lights while it runs them, the keyboard does otherwise.
static void light_key(uint8_t n) {
    if (!mac_on) lights_light_key(n, timer_read32());
    report(0x11, 3, n, 0, 0); // over the cable the Mac does it; over Bluetooth it follows
}

// Runs before the keyboard's own handling, which swallows the Bluetooth and light keys.
bool pre_process_record_user(uint16_t keycode, keyrecord_t *record) {
    uint32_t now = timer_read32();
    if (IS_QK_LAYER_TAP(keycode)) { // FN1, FN2, Caps: react right away, press and release
        uint8_t led = POS_LED[record->event.key.row * NUM_COLUMN + record->event.key.col];
        report(0x15, led, record->event.pressed, 0, 0);
        lights_fnkey(led, record->event.pressed, now);
    }
    // FN2 + 1..4, a tap: type over that Bluetooth device (it reconnects by itself). Held for a second: the keyboard
    // becomes visible on that number, to pair a new device. FN2 + ESC: type over the cable again.
    if (keycode >= KC_AP2_BT1 && keycode <= KC_AP2_BT4 && !record->event.pressed) {
        if (timer_elapsed32(bt_at) >= 1000) annepro2_ble_broadcast(keycode - KC_AP2_BT1);
        return false;
    }
    if (!record->event.pressed) return true;
    key_wakes(now);
    if (keycode >= KC_AP2_BT1 && keycode <= KC_AP2_BT4) {
        bt_slot = keycode - KC_AP2_BT1 + 1;
        bt_at   = now;
        annepro2_ble_connect(bt_slot - 1);
        report(0x11, 2, bt_slot, 0, 0);
        lights_bt(bt_slot, now);
        return false;
    }
    if (keycode == KC_AP2_USB) {
        bt_slot = 0;
        report(0x11, 2, 0, 0, 0);
        lights_bt(0, now);
        return true;
    }
    uint8_t n = keycode == KC_AP_RGB_MOD ? 1 : keycode == KC_AP_RGB_TOG ? 2 : keycode == KC_AP_RGB_VAD ? 3 : keycode == KC_AP_RGB_VAI ? 4 : 0;
    if (n) {
        light_key(n);
        return false;
    }
    return true;
}

bool process_record_user(uint16_t keycode, keyrecord_t *record) {
    uint32_t now = timer_read32();
    uint8_t  led = POS_LED[record->event.key.row * NUM_COLUMN + record->event.key.col], layer = get_highest_layer(layer_state);
    if (led < NKEYS) {
        report(0x12, led, record->event.pressed, record->tap.count > 0, layer);
        lights_key(led, record->event.pressed, record->tap.count > 0, layer, now);
    }
    // Caps Lock tapped. A Mac ignores a Caps Lock that is let go too soon: over Bluetooth it took 4 of 12 taps
    // held 80 ms (what QMK does by itself, freezing the keyboard meanwhile), 10 of 10 from 160 ms. So it is held
    // 200 ms here, without waiting: housekeeping lets it go.
    if (keycode == LT(FN1, KC_CAPS) && record->tap.count) {
        if (record->event.pressed && !caps_down) {
            caps_guess = !(bt_slot ? ble_capslock.caps_lock : host_keyboard_led_state().caps_lock);
            caps_guessing = true;
            caps_down  = true;
            caps_at    = now;
            register_code(KC_CAPS);
        }
        return false;
    }
    if (keycode == NEXT_BG || keycode == NEXT_PRESS || keycode == CLAUDE_TOG) {
        if (record->event.pressed) light_key(keycode == NEXT_BG ? 5 : keycode == NEXT_PRESS ? 6 : 7);
        return false;
    }
    if (keycode == BATT) {
        if (record->event.pressed) {
            if (batt_level != 255 && timer_elapsed32(batt_timer) < 3000) { // showing: press again to hide
                batt_level = 255;
            } else {
                batt_level = battery_percent();
                batt_timer = now;
            }
            report(0x11, 1, batt_level, 0, 0);
            lights_battery(batt_level, now);
        }
        return false;
    }
    return true;
}

#else // ---------- C15: the layout, the Bluetooth keys and QMK's own light ----------

// Bump to apply the default light again on the next flash.
#    define SETUP_VERSION 0x544D0002

void keyboard_post_init_user(void) {
    // Once: a calm default light (slow blue-violet twinkle, not the rainbow).
    if (eeconfig_read_user() != SETUP_VERSION) {
        rgb_matrix_mode(RGB_MATRIX_STARLIGHT_SMOOTH);
        rgb_matrix_sethsv(180, 255, 200);
        rgb_matrix_set_speed(40);
        eeconfig_update_user(SETUP_VERSION);
    }
}

bool pre_process_record_user(uint16_t keycode, keyrecord_t *record) {
    if (!record->event.pressed) return true;
    if (keycode >= KC_AP2_BT1 && keycode <= KC_AP2_BT4) {
        bt_slot = keycode - KC_AP2_BT1 + 1;
        annepro2_ble_broadcast(bt_slot - 1); // same as the keyboard code, minus the rapid blink
        return false;
    }
    if (keycode == KC_AP2_USB) bt_slot = 0;
    return true;
}

bool process_record_user(uint16_t keycode, keyrecord_t *record) { return keycode < BATT; }

#endif
