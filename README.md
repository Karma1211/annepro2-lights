# Anne Pro 2 Lights

Custom firmware and a Mac light studio for the Anne Pro 2 keyboard: calm moving backgrounds, key-press effects, effects for special keys (Backspace, Enter, Space, arrows...), and a light that runs around the board while Claude Code or Codex is working. The lights run on the keyboard itself, so they keep going on Bluetooth with the cable out and the Mac asleep.

Built on [Open Anne Pro](https://github.com/OpenAnnePro): QMK for the keys and Bluetooth, Shine for the light chip, annepro2-tools for flashing. Made and tested on one C18 keyboard with an Apple silicon Mac.

## What you need

- An Anne Pro 2. The **C18** gets everything. The **C15** gets the key layout only (the light engine does not fit its memory). On the underside, "obinslab" in the circle = C15, "Anne Pro" = C18. `flash.sh` also checks the model itself.
- An Apple silicon Mac with Xcode command line tools, node, python3 and Rust: `xcode-select --install`, then `brew install node python rust`.
- A USB cable for the first flash.

Custom firmware is at your own risk. The flash-mode bootloader is never overwritten, so you can always go back to stock (see the end of this page).

## Install

```bash
./setup.sh                 # once: firmware sources at tested versions, ARM compiler, flashing tool, light chip build
firmware/build.sh          # builds the keys firmware (both models)
./flash.sh --all           # keyboard in flash mode first: unplug, hold ESC, plug back in (lights stay off)
app/install-server.sh      # the light server, started at login
app/build.sh --install     # the menu bar app (optional)
```

After the first flash the keyboard has a new USB identity ("Anne Pro 2 C18 (QMK)"), so macOS blocks it until you click Allow on "Allow accessory to connect?". Until you do, it looks broken (rainbow lights, no typing).

Later updates only need `firmware/build.sh` and `./flash.sh` (keys firmware only). With the light server running, `flash.sh` puts the keyboard into flash mode by itself. The Bluetooth chip is never flashed.

## Keys

Hold FN2 (bottom row, between FN1 and right Ctrl; tapped, it is the Down arrow) and press:

| Key | Does |
| --- | --- |
| ESC | type over the cable |
| 1 to 4 | type over Bluetooth device 1 to 4 (tap: connect, hold 1 second: make it visible for pairing) |
| 5 | Claude / Codex working light on or off |
| 6 | next key-press effect |
| 7 | next background |
| 8 | battery on the number row, one key per 10% (press again to hide) |
| 9 | next color set |
| 0 | lights on or off |
| - and = | dimmer, brighter |

Holding FN2 lights only the keys that do something, color-coded, with the device in use in white. While FN2 is held, the first press of 6, 7, 9 or 0 shows the change itself on the board. Caps Lock held = FN1, tapped = Caps Lock (held 200 ms for the computer, because a Mac misses short taps over Bluetooth). Tapping right Shift, FN1, FN2 or right Ctrl gives the arrow keys.

## Light page and Mac app

The light server (`node studio/serve.mjs`, started at login by `app/install-server.sh`) runs the lights and serves the page at http://localhost:4321. Log: `~/Library/Logs/annepro2-lights.log`.

The page has three tabs. Background (colors, sliders for speed, amount and brightness, a live preview tile per background), Key press (colors, speed, a tile per effect), Special keys (switch, speed, color, Try). Changes save to `setup.json`, custom colors to `my-colors.json`, and show on the real keyboard at once. The keyboard picture is a mirror, not a simulation: the server streams the exact frames it sends to the keys, so the picture and the keyboard always match. With no keyboard plugged in the server still draws, and typing or clicking on the page stands in for the keys.

Color rules: a selected color is shown as that exact color. Effects cover a key in their own color and never blend with the background. Black means the key is off. Nothing flashes or strobes: everything fades.

**Anne Pro Lights** (`app/main.swift`) shows the same page in the menu bar (click: pop-up, right click: Open Window, Reload, Start at Login, Quit) and in a window of its own. The app only shows the page: quit it and the lights keep running.

```bash
app/build.sh             # build into app/build/
app/build.sh --check     # build, open the pop-up and window, save a picture of each into app/build/check/, quit
app/build.sh --install   # build, copy to /Applications, start it, start at login
launchctl kickstart -k gui/$(id -u)/local.annepro2.lights   # restart the light server after changing studio/
launchctl bootout gui/$(id -u)/local.annepro2.lights        # stop it; delete ~/Library/LaunchAgents/local.annepro2.lights.plist to remove it
```

Files: `studio/effects.js` (all the light math), `live.js` (what is pressed or held right now), `page.js` (the page), `keyboard.mjs` (the keyboard over USB and the mirror), `serve.mjs` (server), `onboard.js` (packs the setup for the keyboard).

## Claude Code and Codex working light

While an assistant works, a light runs around the edge of the board, and it pulses four times when the last session finishes. Claude uses the color set under Special keys > Working light, Codex uses blue. When both work at once their colors run half a lap apart. FN2 + 5 switches it on or off.

Add these hooks to `~/.claude/settings.json`, with your own path to this folder (for Codex, the same three in `~/.codex/hooks.json` with `/api/codex` instead of `/api/claude`):

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "jq -c '{session_id, cwd}' 2>/dev/null | curl -s -m 1 -X POST 'http://localhost:4321/api/claude?state=working' -H 'content-type: application/json' -d @- 2>/dev/null | '/path/to/annepro2-lights/studio/tools/kblink' hook >/dev/null 2>&1 || true" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "jq -c '{session_id, cwd}' 2>/dev/null | curl -s -m 1 -X POST 'http://localhost:4321/api/claude?state=done' -H 'content-type: application/json' -d @- 2>/dev/null | '/path/to/annepro2-lights/studio/tools/kblink' hook >/dev/null 2>&1 || true" }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "jq -c '{session_id, cwd}' 2>/dev/null | curl -s -m 1 -X POST 'http://localhost:4321/api/claude?state=done' -H 'content-type: application/json' -d @- 2>/dev/null | '/path/to/annepro2-lights/studio/tools/kblink' hook >/dev/null 2>&1 || true" }] }]
  }
}
```

The hooks send only the session ID and working folder to the light server on your own Mac. Sessions started by the claude-mem plugin are ignored. To tell when a Claude turn has really finished, the server reads the end of that session's transcript in `~/.claude/projects`. When a Codex Desktop chat cannot reach the hook, the server watches the local Codex session log (`~/.codex/sessions`) for turn start, finish and cancel records instead. Nothing leaves the Mac.

## Lights without the Mac (Bluetooth, a charger, the server off)

The C18 runs the same lights by itself. `firmware/tamer/lights.c` is a copy of the light engine (`studio/effects.js`, `studio/live.js`) in whole-number math, because the keyboard's chip has no floating point. Whenever the Mac has sent no colors for 1.5 seconds the keyboard draws its own frames, about 30 a second, a few keys at a time so typing never waits. When the Mac returns, its colors take over again.

- The Mac sends the setup to the keyboard every time it changes (packed into 146 bytes). The keyboard stores it, so it survives being switched off.
- The Mac also sends its clock with every frame, so the keyboard carries on from the same moment of the background.
- FN2 + 6, 7, 9, 0, - and = work on the keyboard alone. What was changed that way goes back to the Mac when it reconnects.
- With every key dark for 3 seconds (asleep after 15 minutes without typing, or switched off with FN2 + 0) the power to the LEDs is cut. It comes back on the first key. Lit keys drain the battery much faster than typing does.
- QMK normally parks the whole keyboard while USB is suspended, and a pulled cable looks exactly the same to the chip: no lights and no typing on battery. `firmware/tamer/rules.mk` switches that off (`NO_USB_STARTUP_CHECK`). A key still wakes a sleeping Mac.
- QMK's own light effects are left out of the C18 firmware to make room (45 KB of the 48 KB the bootloader offers).

When an effect changes in `studio/effects.js`, change it in `lights.c` too and run `node firmware/test/run.mjs`. `firmware/gen.mjs` (run by `firmware/build.sh`) writes the tables both share, `firmware/tamer/lights_data.h`.

## The Mac's line to the keyboard over Bluetooth

The keyboard's Bluetooth chip (stock firmware) carries key presses to the Mac and one thing back: the lock lights. Every write of the lock lights reaches the main chip, changed or not, about 30 a second, and carries the Caps Lock bit. So that bit is used as a slow line: a write after a second of quiet is Caps Lock itself, writes that follow within a second are a run of data bits (format at the top of the Bluetooth section in `firmware/tamer/keymap.c`). The Mac's own Caps Lock is never touched.

- `studio/tools/kblink.c` is the sender (built by `setup.sh`).
- macOS only lets a program write to a keyboard, or see its keys, if it has Input Monitoring. The light server usually does not, but the app that runs your Claude or Codex hooks can (allow it under System Settings > Privacy & Security > Input Monitoring if macOS asks). So each hook pipes the server's answer into `kblink hook`, which leaves a courier running in the background (it ends after 12 hours without a hook). Without the hooks, the lights still run on Bluetooth, but the page cannot follow the keyboard.
- The courier asks the server every second what to send: assistant working or finished, setup changes from the page, the clock every 5 minutes, and quiet-time light shows.
- The courier also reports which keys are pressed on the Anne Pro (read from macOS, that keyboard only, passed to the light server on the same Mac, nothing stored). That is how the page shows key presses with the cable out.
- The keyboard talks back over Bluetooth too: a keyboard report has a spare byte that computers never read as a key, and the keyboard uses it for what macOS cannot see (FN1 / FN2, the light keys, device switches, the battery row; format at `report()` in `keymap.c`). Note: a report that starts with 1 ("too many keys") is NOT ignored by a Mac, its key gets typed. Do not use that.
- When the Bluetooth connection is remade, macOS gives it a new connection and the old one stays open but deaf. The courier checks once a second and moves to the new one.

## Light chip patch

Shine dims each LED by switching it off after 0 to 64 ticks of a timer that fires 80,000 times a second. Every byte of color data used to interrupt it twice, holding the timer up for a few millionths of a second, so dim keys twitched whenever colors came in. `firmware/shine.patch` (applied by `setup.sh`) moves serial reading into the timer interrupt while the LEDs are lit, after the LED lines are set, and the main thread takes the bytes from a ring without sleeping or locking. With the LEDs off it is the old interrupt again. The light chip still has 64 brightness steps and takes about 27 ms to receive a full frame, so the lights top out near 30 frames a second. The patch has been tested on a C18 only; it builds for the C15 but has not run on one.

If the light chip ever stops answering after a bad Shine build, it cannot be restarted from the Mac and `./flash.sh --all` hangs at the lights step. Switch the keyboard off at the back, unplug it, hold ESC and plug it back in (both chips then wait in their loaders), run `./flash.sh --all` with a good build, and switch it back on. To rebuild Shine without the patch: `git -C src/AnnePro2-Shine checkout -- .`, then the Shine `make` lines in `setup.sh`.

## Tests

Run from this folder:

- `node firmware/test/run.mjs`: every background, key-press effect and special key drawn by the page's engine and the keyboard's, compared light by light. No keyboard needed.
- `node firmware/test/stress.mjs`: extreme settings and 20 minutes of random use under the compiler's memory and overflow checkers. No keyboard needed; run it after `run.mjs`.
- `node firmware/test/device.mjs`: the same comparison on the real keyboard, frame times, a hand-over, and a pretend cable pull (keyboard plugged in, light server running).
- `node firmware/test/restart.mjs`: the keyboard restarts with the Mac silent and has to come back with your setup (steps at the top of the file).
- `node firmware/test/bt.mjs`: the Bluetooth line end to end (cable in, Bluetooth paired).

Health check: `curl -s localhost:4321/api/keyboard`. `joins` above 1 or `stalls` above 0 mean the Mac side paused and the keyboard fell back to its own lights for a moment.

## Go back to stock

The flash-mode bootloader is never overwritten, so ESC + plug in always works, even after a bad flash.

1. ObinsKit, the official app, from [Hexcore](https://hexcore.xyz/obinskit): put the keyboard in flash mode, open ObinsKit, run the firmware update. It sometimes struggles on Mac; on Windows it works.
2. Or with the stock files from Obins (C18 v2.36.3: `key-c18-2.36.3.bin`, `rgb-c18-2.33.2.bin`), in flash mode:
   ```bash
   src/annepro2-tools/target/release/annepro2_tools key-c18-2.36.3.bin
   src/annepro2-tools/target/release/annepro2_tools --boot -t led rgb-c18-2.33.2.bin
   ```
   Obins' firmware is theirs and is not included here.

## License and credits

GPL-2.0, the same as the projects it builds on: [QMK](https://github.com/qmk/qmk_firmware), [AnnePro2-Shine](https://github.com/OpenAnnePro/AnnePro2-Shine) and [annepro2-tools](https://github.com/OpenAnnePro/annepro2-tools) by Open Anne Pro. The battery reading is adapted from KazmirBO's annepro2 fork (GPL-2.0-or-later).
