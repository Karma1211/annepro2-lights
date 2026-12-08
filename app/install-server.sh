#!/bin/bash
# Runs the light server (node studio/serve.mjs) at login and restarts it if it stops.
# Log: ~/Library/Logs/annepro2-lights.log. Remove: see README, "Light page and Mac app".
set -euo pipefail
cd "$(dirname "$0")/.."
NODE=$(command -v node) || { echo "Install node first."; exit 1; }
AGENT="$HOME/Library/LaunchAgents/local.annepro2.lights.plist"
LOG="$HOME/Library/Logs/annepro2-lights.log"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.annepro2.lights</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$PWD/studio/serve.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/local.annepro2.lights" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$AGENT"
echo "Light server started (http://localhost:4321) and set to start at login."
