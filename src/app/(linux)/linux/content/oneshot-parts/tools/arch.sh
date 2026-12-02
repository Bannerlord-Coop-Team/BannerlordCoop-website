# ---- tools + Steam -----------------------------------------------------------
need_tools=0
have curl || need_tools=1
have python3 || need_tools=1
have ss || need_tools=1
{ have 7z || have 7zz || have 7za; } || need_tools=1
if [ "$need_tools" = 1 ]; then
  say "Installing missing tools (sudo). Arch does not support partial upgrades. If the package database is stale, run pacman -Syu first, then rerun this script."
  as_root pacman -S --noconfirm --needed curl 7zip python iproute2
else
  note "curl, 7-Zip, python3 and ss are already installed."
fi
if steam_present; then note "Steam is already installed."; else
  say "Installing Steam (multilib, sudo)"
  if ! grep -q '^\[multilib\]' /etc/pacman.conf; then
    as_root sed -i '/^#\[multilib\]/{s/^#//;n;s/^#//}' /etc/pacman.conf
    grep -q '^\[multilib\]' /etc/pacman.conf || printf '\n[multilib]\nInclude = /etc/pacman.d/mirrorlist\n' | as_root tee -a /etc/pacman.conf >/dev/null
  fi
  as_root pacman -S --noconfirm --needed steam
fi

