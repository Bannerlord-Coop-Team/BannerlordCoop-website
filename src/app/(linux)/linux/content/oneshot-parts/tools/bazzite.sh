# ---- tools + Steam -----------------------------------------------------------
for t in curl python3 sha256sum ss; do have "$t" || die "$t is missing. Bazzite is immutable: do not run dnf or rpm-ostree. Install it in a Distrobox, then run this script again."; done
if steam_present; then note "Steam found: $(command -v steam)"
elif have flatpak; then
  say "Steam not found - installing Flatpak Steam for your user"
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
  flatpak install --user -y flathub com.valvesoftware.Steam
else note "Steam not found. Bazzite normally ships it; otherwise install it from the Bazzite store."; fi

