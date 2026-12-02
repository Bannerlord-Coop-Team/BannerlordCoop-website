# ---- tools + Steam -----------------------------------------------------------
need_tools=0
have curl || need_tools=1
have python3 || need_tools=1
have ss || need_tools=1
{ have 7z || have 7zz || have 7za; } || need_tools=1
if [ "$need_tools" = 1 ]; then
  say "Installing tools (sudo)"
  as_root dnf install -y curl python3 iproute
  as_root dnf install -y 7zip || as_root dnf install -y p7zip p7zip-plugins
else
  note "curl, 7-Zip, python3 and ss are already installed."
fi
if steam_present; then note "Steam is already installed."; else
  say "Installing Steam from RPM Fusion (sudo)"
  FEDORA_VER="$(rpm -E %fedora)"
  rpm -q rpmfusion-free-release >/dev/null 2>&1 || as_root dnf install -y "https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-${FEDORA_VER}.noarch.rpm"
  rpm -q rpmfusion-nonfree-release >/dev/null 2>&1 || as_root dnf install -y "https://mirrors.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-${FEDORA_VER}.noarch.rpm"
  as_root dnf install -y steam
fi

