# ---- 4. unpack ---------------------------------------------------------------
say "Unpacking into $COOP_DIR"
if step_done "unpack-client" && [ -f "$COOP_DIR/client-module/Coop/SubModule.xml" ]; then
  note "Client module already unpacked."
elif [ ! -f "$COOP_DIR/client-module/Coop/SubModule.xml" ]; then
  python3 - "$COOP_DIR/downloads/$CLIENT_NAME" "$COOP_DIR" <<'PY' || fail "The client archive is not what we expected." "SubModule.xml was not found after unpacking the client zip." "Delete $COOP_DIR/client-module and $COOP_DIR/client-module.tmp, then: $(resume_cmd)"
import os, shutil, sys, zipfile
zpath, root = sys.argv[1], sys.argv[2]
tmp, dest = os.path.join(root, "client-module.tmp"), os.path.join(root, "client-module", "Coop")
shutil.rmtree(tmp, ignore_errors=True)
zipfile.ZipFile(zpath).extractall(tmp)
hits = [d for d, _, files in os.walk(tmp) if "SubModule.xml" in files]
if not hits:
    sys.exit("no SubModule.xml in the client archive")
shutil.rmtree(os.path.join(root, "client-module"), ignore_errors=True)
shutil.copytree(sorted(hits, key=len)[0], dest)
shutil.rmtree(tmp, ignore_errors=True)
PY
  mark_done "unpack-client"
fi
[ -f "$COOP_DIR/client-module/Coop/SubModule.xml" ] && mark_done "unpack-client"
note "Client module: $COOP_DIR/client-module/Coop"
if [ "${COOP_SKIP_SERVER:-0}" = 1 ]; then
  note "COOP_SKIP_SERVER=1: server archive skipped."
elif step_done "unpack-server" && [ -f "$SERVER_DIR/BannerlordCoopServer.exe" ]; then
  note "Server already unpacked."
elif [ ! -f "$SERVER_DIR/BannerlordCoopServer.exe" ]; then
  find_7z || fail "7-Zip is missing." "The server archive is a 7z file and no 7zz/7z/7za is on PATH." "Install 7-Zip (or re-run the tools step), then: $(resume_cmd)"
  rm -rf "$SERVER_DIR.tmp"; mkdir -p "$SERVER_DIR.tmp"
  "$SEVENZ" x -y -bso0 -bsp0 "-o$SERVER_DIR.tmp" "$COOP_DIR/downloads/$SERVER_NAME"
  [ -f "$SERVER_DIR.tmp/BannerlordCoopServer.exe" ] || fail "BannerlordCoopServer.exe not found after unpacking." "The server 7z did not contain BannerlordCoopServer.exe." "Delete $SERVER_DIR.tmp and re-run: $(resume_cmd)"
  rm -rf "$SERVER_DIR"; mv "$SERVER_DIR.tmp" "$SERVER_DIR"
  mark_done "unpack-server"
fi
[ -f "$SERVER_DIR/BannerlordCoopServer.exe" ] && mark_done "unpack-server"
[ -f "$SERVER_DIR/BannerlordCoopServer.exe" ] && note "Server: $SERVER_DIR" || true
printf '%s\n' "$TAG" > "$COOP_DIR/RESOLVED_VERSION.txt"

