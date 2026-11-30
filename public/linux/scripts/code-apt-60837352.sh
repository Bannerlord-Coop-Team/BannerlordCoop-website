#!/usr/bin/env bash
# Ubuntu, Debian, Linux Mint and Pop!_OS. Installs only what is missing.
set -euo pipefail

# Succeeds when the named program is on PATH.
have() {
  command -v "$1" >/dev/null 2>&1
}

# need=1 means at least one tool is missing and apt must run.
need=0
if ! have curl; then need=1; fi
if ! have python3; then need=1; fi
if ! have ss; then need=1; fi
# 7-Zip ships under three names, depending on the package.
if ! have 7z && ! have 7zz && ! have 7za; then need=1; fi

if [ "$need" = 0 ]; then
  printf '%s\n' 'curl, 7-Zip, python3 and ss are already installed.'
  exit 0
fi

sudo apt-get update
sudo apt-get install -y curl ca-certificates p7zip-full iproute2 python3
