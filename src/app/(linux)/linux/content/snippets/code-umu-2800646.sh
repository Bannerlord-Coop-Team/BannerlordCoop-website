#!/usr/bin/env bash
# Starts the Bannerlord Co-op server through umu-run (Proton). Override the folders with
# SERVER_DIR and DATA_DIR. Extra arguments are passed to the server.
set -euo pipefail

SERVER_DIR="${SERVER_DIR:-$HOME/Games/BannerlordCoop/server}"
DATA_DIR="${DATA_DIR:-$HOME/Games/BannerlordCoop/server-data}"

if ! command -v umu-run >/dev/null 2>&1; then
  printf '%s\n' 'umu-run is not installed.' >&2
  exit 1
fi

mkdir -p "$DATA_DIR"
cd "$SERVER_DIR"
exec umu-run "$SERVER_DIR/BannerlordCoopServer.exe" --data-dir "Z:$DATA_DIR" --no-watchdog "$@"
