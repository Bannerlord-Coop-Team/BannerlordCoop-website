#!/usr/bin/env bash
# SteamOS is read-only. These checks do not install anything and do not run pacman.
set -euo pipefail

# Succeeds when the named program is on PATH.
have() {
  command -v "$1" >/dev/null 2>&1
}

# Prints "<label>: yes", or "<label>: <hint>" when the program is missing.
report() {
  local program="$1" label="$2" hint="$3"
  if have "$program"; then
    printf '%s\n' "$label: yes"
  else
    printf '%s\n' "$label: $hint"
  fi
}

printf '%s\n' 'SteamOS is read-only. Do not run pacman.'
report steam Steam 'not on PATH (Desktop Mode ships it)'
report flatpak Flatpak 'no'
report curl curl 'missing (use a Distrobox, not pacman)'
report python3 python3 'missing (use a Distrobox, not pacman)'
report ss ss 'missing (use a Distrobox, not pacman)'
if have 7zz || have 7z; then
  printf '%s\n' '7-Zip: yes'
else
  printf '%s\n' '7-Zip: missing (the one-script setup can fetch a user-space copy)'
fi
