# ---- 5. launcher (finds Steam + Proton when you run it) ------------------------
cat > "$COOP_DIR/start-server.sh" <<'LAUNCH'
#!/usr/bin/env bash
# Starts the Co-op dedicated server under Proton. Accept the EULA by writing eula=true in the server-data eula.txt if you agree.
set -euo pipefail
COOP_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$COOP_HOME/server"
DATA_DIR="$COOP_HOME/server-data"   # config, saves and logs live here (not inside the Proton prefix)
if [ -z "${STEAMROOT:-}" ] && [ -f "$COOP_HOME/steam-root.txt" ]; then
  STEAMROOT="$(head -n 1 "$COOP_HOME/steam-root.txt")"
fi
if [ -z "${STEAMROOT:-}" ]; then
  STEAMROOT="$(python3 - <<'PY'
import os, re
home = os.path.expanduser("~")
user = os.environ.get("USER") or os.environ.get("LOGNAME") or ""
seen = []

def add(path):
    path = os.path.realpath(os.path.expanduser(path)) if path else ""
    if path and os.path.isdir(os.path.join(path, "steamapps")) and path not in seen:
        seen.append(path)

def parse_vdf(root):
    vdf = os.path.join(root, "steamapps", "libraryfolders.vdf")
    if not os.path.isfile(vdf):
        return
    try:
        text = open(vdf, "r", encoding="utf-8", errors="replace").read()
    except OSError:
        return
    for m in re.finditer(r'"path"\s*"([^"]+)"', text):
        add(m.group(1).replace("\\\\", "\\"))
    for m in re.finditer(r'"\d+"\s*"(/[^"]+)"', text):
        add(m.group(1))

cands = [
    os.path.join(home, ".local/share/Steam"),
    os.path.join(home, ".steam/steam"),
    os.path.join(home, ".steam/root"),
    os.path.join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam"),
    os.path.join(home, "snap/steam/common/.local/share/Steam"),
    os.path.join(home, "snap/steam/common/.steam/steam"),
]
bases = ["/mnt"]
if user:
    bases = [f"/run/media/{user}", f"/media/{user}", "/mnt"]
for base in bases:
    if not os.path.isdir(base):
        continue
    try:
        names = os.listdir(base)
    except OSError:
        names = []
    for n in names:
        entry = os.path.join(base, n)
        cands += [entry, os.path.join(entry, "SteamLibrary"), os.path.join(entry, "Steam"),
                  os.path.join(entry, ".local/share/Steam"), os.path.join(entry, ".steam/steam")]
for d in cands:
    add(d)
    parse_vdf(d)
for root in list(seen):
    parse_vdf(root)
for p in seen:
    game = os.path.join(p, "steamapps", "common", "Mount & Blade II Bannerlord")
    acf = os.path.join(p, "steamapps", "appmanifest_261550.acf")
    if os.path.isdir(game) or os.path.isfile(acf):
        print(p)
        raise SystemExit
if seen:
    print(seen[0])
PY
)"
fi
if [ -z "${STEAMROOT:-}" ] || [ ! -d "$STEAMROOT/steamapps" ]; then
  printf '%s\n' "Steam library not found." \
    "Cause: none of the usual Steam folders, Flatpak/Snap paths, libraryfolders.vdf entries, or mounted drives contained steamapps." \
    "Fix: STEAMROOT=/path/to/Steam \"$COOP_HOME/start-server.sh\"" \
    "The path must be the folder that contains steamapps." >&2
  exit 1
fi

if [ -z "${PROTON:-}" ]; then
  cfg="$STEAMROOT/steamapps/compatdata/261550/config_info"
  if [ -f "$cfg" ]; then
    cand="$(sed -n '2p' "$cfg" | tr -d '\r')"
    cand="${cand%/files/share/fonts/}/proton"
    [ -x "$cand" ] && PROTON="$cand"
  fi
  # The compatdata "version" file is the prefix format version (for example 10.0-100 or 11.0-100),
  # not the Proton folder name. Stock "Proton N.M" may match via ${ver%%-*}; GE-Proton usually will not,
  # and then this script falls through to the newest GE-Proton.
  if [ -z "${PROTON:-}" ] && [ -f "$STEAMROOT/steamapps/compatdata/261550/version" ]; then
    ver=$(tr -d '\r\n' < "$STEAMROOT/steamapps/compatdata/261550/version")
    for cand in \
      "$STEAMROOT/compatibilitytools.d/$ver/proton" \
      "$STEAMROOT/steamapps/common/$ver/proton" \
      "$STEAMROOT/steamapps/common/Proton $ver/proton" \
      "$STEAMROOT/steamapps/common/Proton ${ver%%-*}/proton"
    do
      [ -n "$ver" ] && [ -x "$cand" ] && PROTON="$cand" && break
    done
  fi
  if [ -z "${PROTON:-}" ]; then
    PROTON="$(ls -d "$STEAMROOT"/compatibilitytools.d/GE-Proton*/proton 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
  if [ -z "${PROTON:-}" ]; then
    PROTON="$(ls -d "$STEAMROOT"/steamapps/common/Proton\ [0-9]*/proton 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
fi
: "${PROTON:?No Proton found. In Steam: Settings > Compatibility (or install Proton-GE), or set PROTON=/path/to/proton.}"
if [ ! -e "$HOME/.steam/sdk64/steamclient.so" ] && [ -e "$STEAMROOT/linux64/steamclient.so" ]; then
  mkdir -p "$HOME/.steam"
  [ -e "$HOME/.steam/sdk64" ] || ln -s "$STEAMROOT/linux64" "$HOME/.steam/sdk64"
  [ -e "$HOME/.steam/sdk32" ] || ln -s "$STEAMROOT/linux32" "$HOME/.steam/sdk32"
  [ -e "$HOME/.steam/steam" ] || ln -s "$STEAMROOT" "$HOME/.steam/steam"
  [ -e "$HOME/.steam/root" ] || ln -s "$STEAMROOT" "$HOME/.steam/root"
fi
if [ ! -e "$HOME/.steam/sdk64/steamclient.so" ]; then
  printf '%s\n' "Steam's steamclient library was not found at \$HOME/.steam/sdk64/steamclient.so. Start Steam once as this user, then try again." >&2
  exit 1
fi
export STEAM_COMPAT_CLIENT_INSTALL_PATH="$STEAMROOT" STEAM_COMPAT_DATA_PATH="$STEAMROOT/steamapps/compatdata/261550"
export STEAM_COMPAT_APP_ID=261550 SteamAppId=261550 SteamGameId=261550
unset PROTON_ENABLE_WAYLAND
mkdir -p "$STEAM_COMPAT_DATA_PATH" "$DATA_DIR"
cd "$SERVER_DIR"
exec "$PROTON" run "$SERVER_DIR/BannerlordCoopServer.exe" --data-dir "Z:$DATA_DIR" --no-watchdog "$@"
LAUNCH
chmod +x "$COOP_DIR/start-server.sh"
note "Launcher: $COOP_DIR/start-server.sh"
mark_done "launcher"

