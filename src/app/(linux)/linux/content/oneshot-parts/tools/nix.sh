# ---- tools + Steam -----------------------------------------------------------
if [ -z "${COOP_IN_NIX:-}" ]; then
  have nix-shell || die "nix-shell not found."
  say "Re-running inside nix-shell (curl, 7zz, python3, iproute2)"
  COOP_IN_NIX=1 COOP_YES=1 exec nix-shell -p curl _7zz python3 iproute2 coreutils gnugrep findutils --run "bash '$0'"
fi
steam_present || note "Steam is not installed. Add  programs.steam.enable = true;  to configuration.nix, then: sudo nixos-rebuild switch"

