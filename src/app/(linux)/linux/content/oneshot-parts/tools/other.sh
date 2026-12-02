# ---- tools + Steam -----------------------------------------------------------
for t in curl python3 sha256sum tar xz; do have "$t" || die "$t is required. Install it with your package manager and run the script again."; done
if steam_present; then note "Steam found: $(command -v steam)"
elif have flatpak; then
  say "Steam not found - installing Flatpak Steam for your user"
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
  flatpak install --user -y flathub com.valvesoftware.Steam
else note "Steam not found. Install Steam with your package manager or from Flathub (com.valvesoftware.Steam)."; fi

