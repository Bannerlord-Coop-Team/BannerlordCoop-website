#!/usr/bin/env bash
# Manjaro. Multilib is enabled by default. If the package database is stale, run pacman -Syu first, then rerun this script.
set -euo pipefail

# Succeeds when the named program is on PATH.
have() {
  command -v "$1" >/dev/null 2>&1
}

# Succeeds when the Flatpak build of Steam is installed.
have_flatpak_steam() {
  if ! have flatpak; then return 1; fi
  flatpak info com.valvesoftware.Steam >/dev/null 2>&1
}

if [ -r /etc/os-release ]; then
  . /etc/os-release
fi

# SteamOS has a read-only root, so pacman is refused there.
if [ "${ID:-}" = steamos ] || [ -x /usr/bin/steamos-readonly ]; then
  printf '%s\n' 'SteamOS is read-only. Do not run pacman. Use the Steam Deck instructions.' >&2
  exit 1
fi

if have steam || have_flatpak_steam; then
  printf '%s\n' 'Steam is already installed.'
  exit 0
fi

sudo pacman -S --needed steam
