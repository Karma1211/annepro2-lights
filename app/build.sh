#!/bin/bash
# Build the Mac app (menu bar pop-up + window for the light page).
#   app/build.sh             build into app/build/
#   app/build.sh --check     build, then run the app's own check: it opens the pop-up and the window, saves a
#                            picture of each page and selftest.json into app/build/check/, and quits
#   app/build.sh --install   build, put it in /Applications, start it, and make it start at login
set -euo pipefail
cd "$(dirname "$0")"
NAME="Anne Pro Lights"
APP="build/$NAME.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/AppIcon.iconset
swiftc -swift-version 5 -O -o "$APP/Contents/MacOS/AnneProLights" main.swift -framework Cocoa -framework WebKit
cp Info.plist "$APP/Contents/Info.plist"
swiftc -swift-version 5 -O -o build/icon icon.swift -framework Cocoa
build/icon build/icon.png
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon.png --out "build/AppIcon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) build/icon.png --out "build/AppIcon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns build/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
codesign --force -s - "$APP" 2>/dev/null
echo "Built $APP"

if [ "${1:-}" = "--check" ]; then
  mkdir -p build/check
  "$APP/Contents/MacOS/AnneProLights" --selftest "$PWD/build/check"
  cat build/check/selftest.json
fi
if [ "${1:-}" = "--install" ]; then
  pkill -x AnneProLights 2>/dev/null || true
  DEST="/Applications/$NAME.app"
  rm -rf "$DEST"
  cp -R "$APP" "$DEST"
  AGENT="$HOME/Library/LaunchAgents/local.annepro2.menubar.plist"
  cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.annepro2.menubar</string>
  <key>ProgramArguments</key>
  <array>
    <string>$DEST/Contents/MacOS/AnneProLights</string>
    <string>--background</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
PLIST
  open "$DEST" --args --background
  echo "Installed $DEST, started, and set to start at login."
fi
