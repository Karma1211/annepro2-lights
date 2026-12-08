#!/bin/bash
# Flash the Anne Pro 2.
#   ./flash.sh         keys firmware only (the usual update; lights and Bluetooth chips are not touched)
#   ./flash.sh --all   keys + lights firmware (first install, or after changing Shine)
# With the light server running (node studio/serve.mjs) the keyboard goes into flash mode by itself.
# Otherwise: unplug it, hold ESC, plug it back in (lights stay off = flash mode).
set -euo pipefail
cd "$(dirname "$0")"
TOOL=src/annepro2-tools/target/release/annepro2_tools

# Prints c15 or c18 when the keyboard is in flash mode (USB 04d9:8008 / 04d9:8009), nothing otherwise.
# The running firmware also uses product 8009, under another vendor, so both numbers are checked.
flash_model() {
  system_profiler SPUSBHostDataType 2>/dev/null | awk '
    /^ *$/ { v = ""; p = "" }
    /USB Vendor ID:/ { v = $NF }
    /USB Product ID:/ { p = $NF }
    v == "0x04d9" && p == "0x8009" { print "c18"; exit }
    v == "0x04d9" && p == "0x8008" { print "c15"; exit }'
}

model=$(flash_model)
if [ -z "$model" ]; then
  curl -s -m 3 -X POST -H 'x-flash: yes' http://localhost:4321/api/flashmode >/dev/null || true
  for _ in 1 2 3 4 5 6 7 8; do sleep 1; model=$(flash_model); [ -n "$model" ] && break; done
fi
if [ -z "$model" ]; then
  echo "Keyboard is not in flash mode. Unplug it, hold ESC, plug it back in, then run this again."
  exit 1
fi

MODEL=$(echo "$model" | tr a-z A-Z)
main=src/qmk_firmware/annepro2_${model}_tamer.bin
echo "Found Anne Pro 2 $MODEL in flash mode."
if [ "${1:-}" = "--all" ]; then
  echo "1/2 Keys and Bluetooth: $main"
  "$TOOL" "$main" | grep -v "^HID Dev\|^00[0-9a-f]0:\|^read back\|^\[INFO\]"
  echo "2/2 Lights"
  "$TOOL" --boot -t led "src/AnnePro2-Shine/build/$MODEL/annepro2-shine-$MODEL.bin" | grep -v "^HID Dev\|^00[0-9a-f]0:\|^read back\|^\[INFO\]"
else
  echo "Keys firmware: $main"
  "$TOOL" --boot "$main" | grep -v "^HID Dev\|^00[0-9a-f]0:\|^read back\|^\[INFO\]"
fi
echo "Done. The keyboard restarts on its own."
