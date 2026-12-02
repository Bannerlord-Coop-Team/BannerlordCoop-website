# ---- 7. summary -----------------------------------------------------------------
GAME_MODULES=""
for d in "$HOME/.local/share/Steam" "$HOME/.steam/steam" "$HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam" "$HOME/snap/steam/common/.local/share/Steam" "$HOME/snap/steam/common/.steam/steam"; do
  [ -d "$d/steamapps/common/Mount & Blade II Bannerlord/Modules" ] && GAME_MODULES="$d/steamapps/common/Mount & Blade II Bannerlord/Modules" && break
done
say "Done. Co-op $TAG is ready in $COOP_DIR"
cat <<SUMMARY

Still to do by hand (the script cannot do these for you):
  1. Steam: log in, own Bannerlord, install it, and run it once so Proton creates its prefix.
  2. Mod: enable Co-op in the Bannerlord launcher. Co-op v0.1.8 needs Bannerlord v1.5.7 (published 21 Nov 2026, UTC).
     Official docs do not support War Sails yet; leave modOptions.warSails off (the default). Keep Birth and Aging and Fast Mode off.
     As of 27 Nov 2026 the Steam Workshop item still targets Bannerlord v1.4.8 and will not match a v0.1.8 server;
     prefer the GitHub module: copy $COOP_DIR/client-module/Coop into ${GAME_MODULES:-"<Bannerlord folder>/Modules"}/,
     or pin COOP_VERSION=v0.1.7 if you stay on v1.4.8. Every player must match the game build, Co-op release $TAG, and the DLC.
  3. First server start: read EULA.md and LICENSE.txt. If you agree, write eula=true in $COOP_DIR/server-data/eula.txt,
     then run $COOP_DIR/start-server.sh in a terminal. Then stop it, edit $COOP_DIR/server-data/server-config.json
     (password, saveName, steam) and start it again. steam:true advertises a public Steam lobby; set a password or use steam:false.
  4. Router: forward UDP 4200 only to this PC if players join over the internet (CGNAT can block this).
     4201 is LAN discovery and does not need a WAN forward.
  5. Check the log shows a "[DedicatedServer] SERVING" line - an open port alone is not proof.
  (NixOS: add  programs.steam.enable = true;  to configuration.nix if Steam is missing. Proton needs Steam's FHS environment, so start the server with:  steam-run "$COOP_DIR/start-server.sh"  (nix-shell -p steam-run).)
SUMMARY
COOP_SETUP_EOF
bash "$HOME/coop-setup.sh" "$@"
