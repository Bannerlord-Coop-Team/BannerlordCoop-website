# Detect STEAMROOT (native / Flatpak / Snap, libraryfolders.vdf, mounted drives). Do not invent paths.
if [ -z "${STEAMROOT:-}" ] && [ -n "${COOP_HOME:-}" ] && [ -f "$COOP_HOME/steam-root.txt" ]; then
  STEAMROOT="$(head -n 1 "$COOP_HOME/steam-root.txt")"
fi
if [ -z "${STEAMROOT:-}" ] && [ -f "$HOME/Games/BannerlordCoop/steam-root.txt" ]; then
  STEAMROOT="$(head -n 1 "$HOME/Games/BannerlordCoop/steam-root.txt")"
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

export STEAMROOT
: "${STEAMROOT:?Set STEAMROOT to your Steam library root (the folder that contains steamapps)}"
export STEAM_COMPAT_CLIENT_INSTALL_PATH="$STEAMROOT"
export STEAM_COMPAT_DATA_PATH="$STEAMROOT/steamapps/compatdata/261550"
export STEAM_COMPAT_APP_ID=261550 SteamAppId=261550 SteamGameId=261550
export SERVER_DIR="$HOME/Games/BannerlordCoop/server"
unset PROTON_ENABLE_WAYLAND