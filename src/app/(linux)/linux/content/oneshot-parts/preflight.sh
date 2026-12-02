# ---- 1b. pre-flight (before packages, downloads or firewall) ----------------
DISK_CHECK_KB=15000000   # ~14 GB: download (~2.65 GB) plus about 7 GB to unpack

has_tty() { can_tty; }

# Library roots: usual Steam dirs, Flatpak, Snap, libraryfolders.vdf, and external drives.
list_steam_roots() {
  python3 - <<'PY'
import os, re, glob
home = os.path.expanduser("~")
user = os.environ.get("USER") or os.environ.get("LOGNAME") or ""
seen = []

def add(path):
    path = os.path.realpath(os.path.expanduser(path)) if path else ""
    if not path or not os.path.isdir(os.path.join(path, "steamapps")):
        return
    if path not in seen:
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
    # older: "1"    "/mnt/lib"
    for m in re.finditer(r'"\d+"\s*"(/[^"]+)"', text):
        add(m.group(1))

for d in (
    os.path.join(home, ".local/share/Steam"),
    os.path.join(home, ".steam/steam"),
    os.path.join(home, ".steam/root"),
    os.path.join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam"),
    os.path.join(home, "snap/steam/common/.local/share/Steam"),
    os.path.join(home, "snap/steam/common/.steam/steam"),
):
    add(d)
    parse_vdf(d)

media_roots = [os.path.join(p, user) if user else p for p in ("/run/media", "/media")] + ["/mnt"]
for base in media_roots:
    if not os.path.isdir(base):
        continue
    try:
        entries = [os.path.join(base, n) for n in os.listdir(base)]
    except OSError:
        continue
    for entry in entries:
        for cand in (
            entry,
            os.path.join(entry, "SteamLibrary"),
            os.path.join(entry, "Steam"),
            os.path.join(entry, "steamapps", ".."),
            os.path.join(entry, ".local/share/Steam"),
            os.path.join(entry, ".steam/steam"),
        ):
            add(cand)
            parse_vdf(cand)

for root in list(seen):
    parse_vdf(root)

for p in seen:
    print(p)
PY
}

# Accept a Steam library root, a steamapps dir, or the Bannerlord game folder.
validate_steam_path() {
  local raw="${1%/}" dest
  [ -n "$raw" ] || return 1
  dest="$(readlink -f "$raw" 2>/dev/null || python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$raw")"
  [ -d "$dest" ] || return 1
  if [ -d "$dest/steamapps" ]; then
    STEAMROOT="$dest"
    return 0
  fi
  if [ "$(basename "$dest")" = steamapps ] && [ -d "$dest" ]; then
    STEAMROOT="$(dirname "$dest")"
    return 0
  fi
  # Game folder: .../steamapps/common/Mount & Blade II Bannerlord
  local parent grand
  parent="$(dirname "$dest")"
  grand="$(dirname "$parent")"
  if [ "$(basename "$parent")" = common ] && [ "$(basename "$grand")" = steamapps ]; then
    STEAMROOT="$(dirname "$grand")"
    return 0
  fi
  # Some people paste the common/ directory
  if [ "$(basename "$dest")" = common ] && [ "$(basename "$parent")" = steamapps ] && [ -d "$parent" ]; then
    STEAMROOT="$(dirname "$parent")"
    return 0
  fi
  return 1
}

find_bannerlord() {
  local root acf game
  GAME_DIR=""
  for root in "$@"; do
    acf="$root/steamapps/appmanifest_261550.acf"
    game="$root/steamapps/common/Mount & Blade II Bannerlord"
    if [ -d "$game" ] || [ -f "$acf" ]; then
      GAME_DIR="$game"
      STEAMROOT="$root"
      return 0
    fi
  done
  return 1
}

discover_steam() {
  STEAMROOT="${STEAMROOT:-}"
  GAME_DIR="${GAME_DIR:-}"
  if [ -n "$STEAMROOT" ]; then
    if validate_steam_path "$STEAMROOT"; then
      note "Using STEAMROOT=$STEAMROOT"
    else
      fail "STEAMROOT is set but is not a Steam library: $STEAMROOT" \
        "The path has no steamapps folder, and it is not the Bannerlord game folder." \
        "Set STEAMROOT to the folder that contains steamapps (or to the Bannerlord folder) and run: $(resume_cmd)"
    fi
  fi
  local roots=() r
  while IFS= read -r r; do
    [ -n "$r" ] && roots+=("$r")
  done < <(list_steam_roots)
  if [ -z "$STEAMROOT" ] && [ "${#roots[@]}" -gt 0 ]; then
    STEAMROOT="${roots[0]}"
    note "Found a Steam library at $STEAMROOT"
  fi
  if [ -n "$STEAMROOT" ]; then
    find_bannerlord "$STEAMROOT" "${roots[@]+"${roots[@]}"}" || true
  else
    find_bannerlord "${roots[@]+"${roots[@]}"}" || true
  fi
  if [ -n "${GAME_DIR:-}" ]; then
    note "Found Bannerlord at $GAME_DIR"
    return 0
  fi
  if [ -n "$STEAMROOT" ]; then
    note "Steam is present but Bannerlord (app 261550) is not in a known library."
  else
    note "No Steam library was found in the usual places, Flatpak/Snap, or mounted drives."
  fi
  # Prompt only when a wrong guess would matter. COOP_YES never hangs.
  if [ "${COOP_YES:-0}" = 1 ] || ! can_tty; then
    note "Continuing without a game path. Set STEAMROOT=/path/to/Steam and re-run with --resume after Bannerlord is installed."
    return 0
  fi
  local guess=""
  while :; do
    guess="$(ask_text "Enter your Steam library or Bannerlord folder (or press Enter to continue without it):")"
    if [ -z "$guess" ]; then
      note "Continuing without a game path."
      return 0
    fi
    if validate_steam_path "$guess"; then
      find_bannerlord "$STEAMROOT" || true
      note "Using STEAMROOT=$STEAMROOT"
      [ -n "${GAME_DIR:-}" ] && note "Found Bannerlord at $GAME_DIR"
      return 0
    fi
    printf '%s\n' "That path is not a Steam library or Bannerlord folder (it needs a steamapps directory)."
    note "Try the folder that contains steamapps, or .../steamapps/common/Mount & Blade II Bannerlord."
  done
}

preflight_network() {
  local gh_code=""
  have curl || return 0
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    gh_code="$(curl -sS -o /dev/null -w '%{http_code}' -A "coop-linux-guide" --max-time 15 -H "Authorization: Bearer ${GITHUB_TOKEN}" https://api.github.com || true)"
    log_line "preflight GitHub HTTP $gh_code (token present, not logged)"
  else
    gh_code="$(curl -sS -o /dev/null -w '%{http_code}' -A "coop-linux-guide" --max-time 15 https://api.github.com || true)"
    log_line "preflight GitHub HTTP $gh_code"
  fi
  case "$gh_code" in
    200|301|302) ;;
    403|429) fail "GitHub is rate-limiting this network (HTTP ${gh_code})." \
      "api.github.com refused the request because this network sent too many unauthenticated calls." \
      "Wait an hour, or set GITHUB_TOKEN to a GitHub token and run: $(resume_cmd)" ;;
    000|"") fail "Cannot reach api.github.com." \
      "The network check got no HTTP response (offline, DNS, or a firewall)." \
      "Check the network with: curl -I https://api.github.com   then $(resume_cmd)" ;;
    *) fail "GitHub answered HTTP ${gh_code}." \
      "The GitHub API did not return a normal success code." \
      "Check the network, or download the files from https://github.com/Bannerlord-Coop-Team/BannerlordCoop/releases and run: $(resume_cmd)" ;;
  esac
}

preflight_disk() {
  local target="$COOP_DIR" free_kb=0
  if [ ! -d "$target" ]; then
    target="$(dirname "$COOP_DIR")"
  fi
  [ -d "$target" ] || target="$HOME"
  read -r _ _ _ free_kb _ < <(df -Pk "$target" | tail -n 1)
  if [ "${free_kb:-0}" -lt "$DISK_CHECK_KB" ]; then
    note "Only $((free_kb / 1048576)) GB free in $target; the download and unpack need about 7 GB (plus headroom)."
    if [ "${COOP_YES:-0}" = 1 ] || ! can_tty; then
      fail "Not enough free disk space." \
        "There are fewer than about 7 GB free on $target (measured ${free_kb} KB, need ${DISK_CHECK_KB} KB)." \
        "Free space or set COOP_DIR to a larger disk, then: $(resume_cmd)"
    fi
    confirm "Continue anyway?" || fail "Not enough free disk space." \
      "You chose not to continue with fewer than about 7 GB free." \
      "Free space or set COOP_DIR to a larger disk, then: $(resume_cmd)"
  fi
}

preflight_port() {
  local used=""
  if have ss; then
    used="$(ss -uln 2>/dev/null | awk '{print $4, $5}' | grep -E '(^| )(.*:)?4200($| )' || true)"
    # also match :4200 in the usual ss column
    if [ -z "$used" ]; then
      used="$(ss -uln 2>/dev/null | grep -E '(:4200)([[:space:]]|$)' || true)"
    fi
  elif have netstat; then
    used="$(netstat -uln 2>/dev/null | grep -E '(:4200)([[:space:]]|$)' || true)"
  fi
  if [ -n "$used" ]; then
    note "UDP 4200 is already in use. The dedicated server will not bind that port until the other process stops."
    note "After this setup, stop the other listener or start the test server only when the port is free."
  else
    note "UDP 4200 is free."
  fi
}

say "Pre-flight checks"
preflight_network
preflight_disk
preflight_port
discover_steam
echo "Detected: ${PRETTY_NAME:-unknown Linux}."
echo "Install folder: $COOP_DIR"
if [ "${COOP_RESUME:-0}" = 1 ] || [ -d "$STEP_DIR" ]; then
  note "Resuming in $COOP_DIR (finished steps are skipped)."
fi
# Create the folder before Continue? so a no-TTY run still leaves a path,
# then stops with a clear error (COOP_YES=1 continues without prompting).
mkdir -p "$COOP_DIR" "$STEP_DIR"
# --resume skips this prompt so a recovery re-run cannot hang here.
if [ "${COOP_RESUME:-0}" != 1 ]; then
  confirm "Continue?" || fail "Cancelled." "You declined to continue." "The install folder is $COOP_DIR. Run the script again when you are ready. No files were installed."
fi
if [ -n "${STEAMROOT:-}" ]; then
  printf '%s\n' "$STEAMROOT" > "$COOP_DIR/steam-root.txt"
fi
if [ -n "${GAME_DIR:-}" ]; then
  printf '%s\n' "$GAME_DIR" > "$COOP_DIR/game-dir.txt"
fi
