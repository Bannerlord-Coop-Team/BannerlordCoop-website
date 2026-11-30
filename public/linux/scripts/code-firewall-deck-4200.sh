#!/usr/bin/env bash
# SteamOS has no firewall by default. This only prints advice; it does not run ufw, firewall-cmd, or pacman, and it does not change the system.
set -euo pipefail
printf '%s\n' 'SteamOS has no firewall by default. Nothing was changed.'
printf '%s\n' 'Do not run ufw, firewall-cmd, or pacman on the read-only system.'
printf '%s\n' 'If you added a firewall yourself, allow UDP 4200 there. 4201 is LAN discovery only.'
