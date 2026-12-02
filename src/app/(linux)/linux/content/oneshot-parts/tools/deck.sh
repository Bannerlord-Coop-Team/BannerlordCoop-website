# ---- tools + Steam -----------------------------------------------------------
for t in curl python3 sha256sum ss; do have "$t" || die "$t is missing. SteamOS is read-only: do not run pacman. Install it in a Distrobox (Desktop Mode), then run this script again."; done
if steam_present; then note "Steam found: $(command -v steam)"; else note "Steam not found; on a Deck it is preinstalled. Use Desktop Mode."; fi

