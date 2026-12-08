#!/bin/bash
# One-time setup on an Apple silicon Mac. Fetches the firmware sources at the exact versions this project was
# built and tested on, applies its light chip patch, gets the ARM compiler and QMK's Python tools, builds the
# flashing tool and the light chip firmware. Safe to run again: it skips what is already there.
# Needs: Xcode command line tools (git, cc, make), node, python3 and Rust (cargo). With Homebrew:
#   xcode-select --install; brew install node python rust
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || { echo "This setup is for Apple silicon Macs only."; exit 1; }
for tool in git cc make node npm python3 cargo; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. Install it first (see the top of setup.sh)."; exit 1; }
done

QMK_COMMIT=261e936c14c7b732a2fd6c9bd2a5ac4f405a987f
SHINE_COMMIT=0bcaf1c0cbd16ef89f9eade110d267980603f3cd
TOOLS_COMMIT=a13b82c362e928f4f867cb47d3644e07768b40a8
ARM=arm-gnu-toolchain-13.3.rel1-darwin-arm64-arm-none-eabi
ARM_SHA=fb6921db95d345dc7e5e487dd43b745e3a5b4d5c0c7ca4f707347148760317b4

# get <folder> <git url> <commit> [submodules...]: only that commit, no history (QMK's full history is huge).
get() {
  local dir="src/$1"
  if ! git -C "$dir" cat-file -e "$3^{commit}" 2>/dev/null; then
    echo "Downloading $1"
    [ -d "$dir/.git" ] || { git init -q "$dir"; git -C "$dir" remote add origin "$2"; }
    git -C "$dir" fetch -q --depth 1 origin "$3"
  fi
  git -C "$dir" checkout -q "$3"
  shift 3
  [ $# -eq 0 ] || git -C "$dir" submodule update --init --depth 1 -q "$@"
}
mkdir -p src toolchain
get qmk_firmware https://github.com/qmk/qmk_firmware.git "$QMK_COMMIT" lib/chibios lib/chibios-contrib lib/lufa lib/printf
get AnnePro2-Shine https://github.com/OpenAnnePro/AnnePro2-Shine.git "$SHINE_COMMIT" lib/chibios lib/chibios-contrib
get annepro2-tools https://github.com/OpenAnnePro/annepro2-tools.git "$TOOLS_COMMIT"

# The light chip patch (see README, "Light chip"). Applied once.
if git -C src/AnnePro2-Shine apply --reverse --check "$ROOT/firmware/shine.patch" 2>/dev/null; then
  echo "Light chip patch already applied"
else
  git -C src/AnnePro2-Shine apply "$ROOT/firmware/shine.patch"
  echo "Light chip patch applied"
fi

if [ ! -x "toolchain/$ARM/bin/arm-none-eabi-gcc" ]; then
  echo "Downloading the ARM compiler (about 150 MB)"
  curl -fsSL -o "toolchain/$ARM.tar.xz" "https://developer.arm.com/-/media/Files/downloads/gnu/13.3.rel1/binrel/$ARM.tar.xz"
  echo "$ARM_SHA  toolchain/$ARM.tar.xz" | shasum -a 256 -c -
  tar -xf "toolchain/$ARM.tar.xz" -C toolchain
  rm "toolchain/$ARM.tar.xz"
  xattr -dr com.apple.quarantine "toolchain/$ARM" 2>/dev/null || true
fi

if [ ! -x .venv/bin/qmk ]; then
  echo "Installing QMK's Python tools"
  python3 -m venv .venv
  .venv/bin/pip install -q qmk==1.2.0
fi

echo "Building the flashing tool"
(cd src/annepro2-tools && cargo build -q --release)

echo "Building the light chip firmware"
export PATH="$ROOT/toolchain/$ARM/bin:$ROOT/.venv/bin:$PATH"
# Shine's build cannot handle a space in the folder path, so the board files are given as relative paths.
(cd src/AnnePro2-Shine && make -s C18 BOARDSRC=./board/board.c BOARDINC=./board && make -s C15 BOARDSRC=./board/board.c BOARDINC=./board)

npm install --silent
cc -O2 -o studio/tools/kblink studio/tools/kblink.c -framework IOKit -framework CoreFoundation

echo
echo "Setup done. Next: firmware/build.sh, then ./flash.sh --all (see README)."
