/* The keyboard's own light engine. See lights.c. */
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "lights_data.h"

void lights_init(const uint8_t *saved);  // saved: SETUP_SIZE bytes from storage, or NULL for the defaults
bool lights_load(const uint8_t *blob);   // a setup from the Mac (SETUP_SIZE bytes); false if it is not valid
bool lights_patch(uint8_t offset, const uint8_t *bytes, uint8_t count); // change a few bytes of the setup in use
const uint8_t *lights_setup(void);       // the setup in use, SETUP_SIZE bytes, ready to store

// One frame: begin once, then render the keys in as many slices as you like.
// now: the keyboard's own clock in ms. clock: the clock the background runs on (the Mac's, while it is known,
// so the picture carries on where the Mac left it).
void lights_begin(uint32_t now, uint32_t clock);
void lights_render(uint8_t first, uint8_t count, uint8_t (*out)[3]); // final colors, brightness applied
void lights_plain(bool on);              // true: draw the background only, as if nothing was pressed (for checks)

// What happens on the keyboard.
void lights_key(uint8_t led, bool down, bool tap, uint8_t layer, uint32_t now);
void lights_fnkey(uint8_t led, bool down, uint32_t now); // FN1 / FN2 the instant they move
void lights_layers(uint8_t bits);                        // bit 1: FN1 layer on, bit 2: FN2 layer on
void lights_caps(bool on);
void lights_show(uint8_t event, uint8_t key, uint8_t value, uint16_t hue, uint32_t now); // play one event (EV_ in lights_data.h)
void lights_claude(uint8_t mode, uint32_t now); // a Claude session is working; done: one just finished (4 pulses)
void lights_light_key(uint8_t n, uint32_t now); // 1 next colors, 2 on/off, 3 dimmer, 4 brighter, 5 next background, 6 next key-press effect, 7 Claude light on/off
void lights_battery(uint8_t percent, uint32_t now); // 255 hides it
void lights_bt(uint8_t slot, uint32_t now);         // 0 = USB, 1..4 = Bluetooth device

bool    lights_take_dirty(void);   // the setup changed and wants storing (clears the flag)
uint8_t lights_changed(void);      // the setup was changed on the keyboard since the Mac last sent one
uint8_t lights_theme(void);        // which built-in color set the background uses (255 = none of them)
bool    lights_off(void);
void    lights_set_off(bool off);  // lights switched off with FN2 + 0
