# ---- tools + Steam -----------------------------------------------------------
need_tools=0
have curl || need_tools=1
have python3 || need_tools=1
have ss || need_tools=1
{ have 7z || have 7zz || have 7za; } || need_tools=1
if [ "$need_tools" = 1 ]; then
  say "Installing tools (sudo)"
  as_root zypper --non-interactive install curl python3 iproute2
  as_root zypper --non-interactive install 7zip || as_root zypper --non-interactive install p7zip
else
  note "curl, 7-Zip, python3 and ss are already installed."
fi
if steam_present; then note "Steam is already installed."; else
  say "Installing Steam (non-OSS repository, sudo)"
  for r in repo-non-oss openSUSE:repo-non-oss; do as_root zypper --non-interactive modifyrepo --enable "$r" 2>/dev/null || true; done
  as_root zypper --non-interactive refresh
  if ! as_root zypper --non-interactive install steam; then
    note "No 'steam' package for this openSUSE release - using Flatpak Steam instead."
    have flatpak || as_root zypper --non-interactive install flatpak
    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    flatpak install --user -y flathub com.valvesoftware.Steam
  fi
fi

