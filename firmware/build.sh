#!/bin/bash
# Build Tamer's keymap (QMK, keys + Bluetooth + live mode) for both Anne Pro 2 models.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
export PATH="$ROOT/toolchain/arm-gnu-toolchain-13.3.rel1-darwin-arm64-arm-none-eabi/bin:$ROOT/.venv/bin:$PATH"
QMK="$ROOT/src/qmk_firmware"
node firmware/gen.mjs # the light engine's tables, from the page's code
# One small change to the board's own code (how it reads the Bluetooth chip), kept here as a patch.
git -C "$QMK" checkout -q -- keyboards/annepro2/annepro2.c keyboards/annepro2/annepro2.h
git -C "$QMK" apply "$ROOT/firmware/board.patch"
rm -rf "$QMK/keyboards/annepro2/keymaps/tamer"
cp -R firmware/tamer "$QMK/keyboards/annepro2/keymaps/tamer"
(cd "$QMK" && QMK_HOME="$QMK" make annepro2/c18:tamer annepro2/c15:tamer SKIP_GIT=yes)
ls -la "$QMK"/annepro2_c1?_tamer.bin
