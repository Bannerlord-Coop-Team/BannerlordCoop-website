#!/usr/bin/env bash
# Starts the dedicated server with Wine.
# Players have reported WineHQ Wine 11.0 reaching SERVING. Debian's stock Wine 8 has been reported not to.
# 11.0 is the version those player reports used.
set -euo pipefail
SERVER_DIR="${SERVER_DIR:-$HOME/Games/BannerlordCoop/server}"
DATA_DIR="${DATA_DIR:-$HOME/Games/BannerlordCoop/server-data}"
if [ -n "${WINE:-}" ]; then
  WINE_BIN="$WINE"
elif command -v wine >/dev/null 2>&1; then
  WINE_BIN="$(command -v wine)"
elif command -v wine64 >/dev/null 2>&1; then
  WINE_BIN="$(command -v wine64)"
else
  printf '%s\n' 'wine is not installed. Players have reported WineHQ Wine 11.0 reaching SERVING. Debian stock Wine 8 has been reported not to.' >&2
  exit 1
fi
if [ ! -f "$SERVER_DIR/BannerlordCoopServer.exe" ]; then
  printf '%s\n' "Server executable not found: $SERVER_DIR/BannerlordCoopServer.exe" >&2
  exit 1
fi
mkdir -p "$DATA_DIR"
cd "$SERVER_DIR"
if command -v xvfb-run >/dev/null 2>&1; then
  exec xvfb-run -a "$WINE_BIN" "$SERVER_DIR/BannerlordCoopServer.exe" --data-dir "Z:$DATA_DIR" --no-watchdog "$@"
elif [ -n "${DISPLAY:-}" ]; then
  exec "$WINE_BIN" "$SERVER_DIR/BannerlordCoopServer.exe" --data-dir "Z:$DATA_DIR" --no-watchdog "$@"
else
  printf '%s\n' 'Wine needs a display. Install xvfb (then this script uses xvfb-run -a), or set DISPLAY.' >&2
  exit 1
fi
