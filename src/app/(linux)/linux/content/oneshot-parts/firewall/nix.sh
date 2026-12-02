# ---- 6. firewall ---------------------------------------------------------------
say "Firewall"
note "NixOS firewall rules are declarative. Add this to configuration.nix, then run: sudo nixos-rebuild switch"
note '  networking.firewall.allowedUDPPortRanges = [ { from = 4200; to = 4201; } ];'

