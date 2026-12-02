#!/usr/bin/env bash
# Yes when the newest server log shows SERVING and UDP 4200 is listening. Exact port, real exit code.
set -euo pipefail
DATA_DIR="${DATA_DIR:-$HOME/Games/BannerlordCoop/server-data}"
SS="$(command -v ss 2>/dev/null || true)"
if [ -z "$SS" ]; then
  for cand in /usr/sbin/ss /sbin/ss /usr/bin/ss; do
    [ -x "$cand" ] && SS=$cand && break
  done
fi
[ -n "$SS" ] || { printf '%s\n' 'No: ss is not installed, so UDP 4200 cannot be checked.' >&2; exit 1; }
LOG=""
if [ -d "$DATA_DIR/logs" ]; then
  # ls is used instead of find: some minimal images (openSUSE Tumbleweed
  # containers) do not ship findutils, and `set -e` would exit 127 silently.
  LOG="$(ls -1t "$DATA_DIR/logs"/coop-server-*.log 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$LOG" ] || ! grep -F -q '[DedicatedServer] SERVING' "$LOG"; then
  printf '%s\n' "No: no [DedicatedServer] SERVING line in ${LOG:-$DATA_DIR/logs}." >&2
  exit 1
fi
if ! "$SS" -ulnH | awk '$4 ~ /:4200$/ || $5 ~ /:4200$/ { found=1 } END { exit found ? 0 : 1 }'; then
  printf '%s\n' "No: $LOG shows SERVING, but UDP port 4200 is not listening." >&2
  exit 1
fi
printf '%s\n' "Yes: $LOG shows SERVING and UDP 4200 is listening."
