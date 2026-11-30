cat > "$HOME/coop-setup.sh" <<'COOP_SETUP_EOF'
#!/usr/bin/env bash
# ==============================
# Bannerlord Co-op on Linux - one-script setup for Bazzite and other immutable Fedora
# Read it first, then run it. Safe to re-run: finished steps are skipped (or pass --resume).
#
# It will:
#   1. Check Steam (preinstalled on Bazzite) and install 7-Zip for your user only (no root, no layering).
#   2. Download the latest Co-op client + Windows dedicated server from the
#      official GitHub release and verify their SHA-256 checksums (~2.65 GB).
#   3. Unpack them under ~/Games/BannerlordCoop and write start-server.sh.
#   4. Open UDP 4200 if firewalld is running.
# It will NOT: log in to Steam, buy/install Bannerlord, accept the EULA for you,
# enable the mod, touch your router, or start the server.
#
# Options (environment variables and flags):
#   COOP_VERSION=v0.1.7   pin a release (default: latest)
#   COOP_DIR=/path        install folder (default: ~/Games/BannerlordCoop)
#   COOP_YES=1            never prompt; use safe defaults so the script cannot hang
#   STEAMROOT=/path       Steam library root if discovery cannot find it
#   --resume              skip finished steps under COOP_DIR (reruns do this anyway)
# Log: ~/coop-setup.log (tokens and passwords are not written there).
# Re-run the same command, or: bash ~/coop-setup.sh --resume
# ==============================
set -euo pipefail

COOP_DIR="${COOP_DIR:-$HOME/Games/BannerlordCoop}"
SERVER_DIR="$COOP_DIR/server"
COOP_LOG="${COOP_LOG:-$HOME/coop-setup.log}"
COOP_RESUME="${COOP_RESUME:-0}"
for _coop_arg in "$@"; do
  case "$_coop_arg" in
    --resume) COOP_RESUME=1 ;;
    --help|-h)
      printf '%s\n' "Usage: bash $HOME/coop-setup.sh [--resume]" \
        "  --resume     skip steps already finished under \$COOP_DIR (reruns do this anyway)" \
        "  COOP_DIR=    install folder (default: ~/Games/BannerlordCoop)" \
        "  COOP_YES=1   never prompt; use safe defaults so the script cannot hang" \
        "  COOP_VERSION= pin a release (default: latest)" \
        "  STEAMROOT=   Steam library root, if discovery cannot find it" \
        "Log: $COOP_LOG (tokens and passwords are not written there)."
      exit 0
      ;;
  esac
done

redact() {
  sed -E \
    -e 's/Bearer [[:alnum:]_.\/=+-]+/Bearer [REDACTED]/g' \
    -e 's/(GITHUB_TOKEN|GH_TOKEN|TOKEN|PASSWORD|passwd|Authorization)=[^[:space:]]+/\1=[REDACTED]/g' \
    -e 's/(ghp|gho|github_pat)_[A-Za-z0-9_]+/[REDACTED]/g'
}

log_line() {
  mkdir -p "$(dirname "$COOP_LOG")" 2>/dev/null || true
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | redact >> "$COOP_LOG" 2>/dev/null || true
}

say()  { printf '\n==> %s\n' "$*"; log_line "==> $*"; }
note() { printf '    %s\n' "$*"; log_line "    $*"; }

resume_cmd() {
  printf 'COOP_DIR=%q bash %q --resume' "$COOP_DIR" "$HOME/coop-setup.sh"
}

die()  {
  printf '\nERROR: %s\n' "$*" >&2
  log_line "ERROR: $*"
  if [ -n "${DIE_CAUSE:-}" ]; then printf 'Cause: %s\n' "$DIE_CAUSE" >&2; log_line "Cause: $DIE_CAUSE"; fi
  if [ -n "${DIE_FIX:-}" ]; then printf 'Fix: %s\n' "$DIE_FIX" >&2; log_line "Fix: $DIE_FIX"; fi
  printf 'Resume: %s\n' "$(resume_cmd)" >&2
  printf 'A full log is in %s\n' "$COOP_LOG" >&2
  log_line "Resume: $(resume_cmd)"
  exit 1
}

fail() {
  # fail "message" "cause" "fix command"
  DIE_CAUSE="${2:-}"
  DIE_FIX="${3:-}"
  die "$1"
}

have() { command -v "$1" >/dev/null 2>&1; }

can_tty() { [ -c /dev/tty ] && { : < /dev/tty; } 2>/dev/null; }

# Prompts only read /dev/tty. COOP_YES=1 never hangs: it uses the default (Y if $2 is y, else N).
confirm() {
  # COOP_YES=1 never hangs: treat the answer as yes. Pre-flight uses fail() for unsafe cases (low disk).
  if [ "${COOP_YES:-0}" = 1 ]; then
    log_line "confirm (COOP_YES=1): $1"
    return 0
  fi
  if ! can_tty; then
    fail "No terminal to ask on." "This step needs a yes/no answer and there is no terminal." "Re-run with COOP_YES=1 for safe defaults, or in a real terminal: $(resume_cmd)"
  fi
  local a
  read -r -p "$1 [y/N] " a </dev/tty
  log_line "confirm answer=${a:-<default n>}: $1"
  case "$a" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}

# ask_text "prompt" -> writes the line to stdout (empty if COOP_YES or no tty)
ask_text() {
  if [ "${COOP_YES:-0}" = 1 ] || ! can_tty; then
    printf '%s\n' ""
    return 0
  fi
  local a
  read -r -p "$1 " a </dev/tty
  log_line "ask_text: $1 -> (redacted length ${#a})"
  printf '%s\n' "$a"
}

# ask_fetch_action: prints retry, skip, or quit. COOP_YES / no tty -> quit (safe default).
ask_fetch_action() {
  if [ "${COOP_YES:-0}" = 1 ] || ! can_tty; then
    printf '%s\n' quit
    return 0
  fi
  local a
  read -r -p "Download failed. Retry, skip this file, or quit? [retry/skip/quit] " a </dev/tty
  log_line "fetch action: ${a:-<empty>}"
  case "$a" in
    r|R|retry|RETRY|yes|Y|y) printf '%s\n' retry ;;
    s|S|skip|SKIP) printf '%s\n' skip ;;
    *) printf '%s\n' quit ;;
  esac
}

# sudo only for the few steps that change the system
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; elif have sudo; then sudo "$@"; else fail "sudo is required for: $*" "This step needs root and sudo is not available." "Install sudo, or run the printed command as root, then $(resume_cmd)"; fi; }

STEP_DIR="$COOP_DIR/.coop-steps"
step_done() { [ -f "$STEP_DIR/$1.done" ]; }
mark_done() { mkdir -p "$STEP_DIR"; printf '%s\n' "$(date -Iseconds 2>/dev/null || date)" > "$STEP_DIR/$1.done"; log_line "step done: $1"; }

steam_present() {
  have steam && return 0
  have flatpak && flatpak info com.valvesoftware.Steam >/dev/null 2>&1 && return 0
  if type list_steam_roots >/dev/null 2>&1; then
    [ -n "$(list_steam_roots)" ] && return 0
  fi
  [ -d "$HOME/.local/share/Steam/steamapps" ] && return 0
  [ -d "$HOME/.steam/steam/steamapps" ] && return 0
  [ -d "$HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps" ] && return 0
  [ -d "$HOME/snap/steam/common/.local/share/Steam/steamapps" ] && return 0
  [ -d "$HOME/snap/steam/common/.steam/steam/steamapps" ] && return 0
  return 1
}

log_line "==== coop-setup start pid=$$ resume=$COOP_RESUME yes=${COOP_YES:-0} dir=$COOP_DIR ===="
# ---- 1. checks --------------------------------------------------------------
if [ "$(id -u)" -eq 0 ] && [ "${COOP_ALLOW_ROOT:-0}" != 1 ]; then
  die "Run this as your normal user (it uses sudo only where needed). Steam and Proton must not run as root."
fi
[ -r /etc/os-release ] && . /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in *" bazzite "*|*" fedora "*) ;; *)
  note "This script is written for Bazzite / Fedora Atomic but this looks like: ${PRETTY_NAME:-unknown}."
  confirm "Run it anyway?" || die "Cancelled. Nothing was changed."
  ;; esac
note "No system changes except an optional firewalld rule. Tools go in ~/.local/bin; nothing is layered with rpm-ostree."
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
if step_done "tools"; then
  note "Skipping tools: already completed. Delete $STEP_DIR/tools.done to run it again."
else
# ---- tools + Steam -----------------------------------------------------------
for t in curl python3 sha256sum ss; do have "$t" || die "$t is missing. Bazzite is immutable: do not run dnf or rpm-ostree. Install it in a Distrobox, then run this script again."; done
if steam_present; then note "Steam found: $(command -v steam)"
elif have flatpak; then
  say "Steam not found - installing Flatpak Steam for your user"
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
  flatpak install --user -y flathub com.valvesoftware.Steam
else note "Steam not found. Bazzite normally ships it; otherwise install it from the Bazzite store."; fi

  mark_done "tools"
fi
if step_done "seven"; then
  note "Skipping seven: already completed. Delete $STEP_DIR/seven.done to run it again."
else
# ---- 2. 7-Zip (needed for the server archive) -------------------------------
SEVENZ=""
find_7z() { SEVENZ=""; for c in 7zz 7z 7za; do if have "$c"; then SEVENZ="$c"; return 0; fi; done; return 1; }
install_7z_user() {  # official 7-Zip release from github.com/ip7z/7zip, SHA-256 checked, installed into ~/.local/bin
  mkdir -p "$HOME/.local/bin"
  local info; info="$(python3 - <<'PY'
import json, re, urllib.request
req = urllib.request.Request("https://api.github.com/repos/ip7z/7zip/releases/latest", headers={"User-Agent": "coop-linux-guide"})
rel = json.load(urllib.request.urlopen(req, timeout=60))
for a in rel["assets"]:
    if re.fullmatch(r"7z\d+-linux-x64\.tar\.xz", a["name"]) and (a.get("digest") or "").startswith("sha256:"):
        print(a["browser_download_url"], a["digest"][7:]); break
PY
)"
  [ -n "$info" ] || die "Could not find the official 7-Zip download."
  local url sha t; url="${info% *}"; sha="${info#* }"; t="$(mktemp -d)"
  curl -fsSL --retry 3 -o "$t/7z.tar.xz" "$url"
  printf '%s  %s\n' "$sha" "$t/7z.tar.xz" | sha256sum --check --status || die "7-Zip checksum mismatch."
  tar -xJf "$t/7z.tar.xz" -C "$t" 7zz && install -m 755 "$t/7zz" "$HOME/.local/bin/7zz"
  rm -rf "$t"
}
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac
find_7z || { say "Installing 7-Zip for your user (no root)"; install_7z_user; find_7z || die "7-Zip install failed."; }
note "7-Zip: $SEVENZ"

  mark_done "seven"
fi
# ---- 3. resolve + download + verify ----------------------------------------
say "Finding the Co-op release"
mkdir -p "$COOP_DIR/downloads"
CACHED="$COOP_DIR/downloads/RESOLVED.txt"
TAG=""
if [ -z "${COOP_VERSION:-}" ] && [ -f "$CACHED" ]; then
  IFS=$'\t' read -r TAG CLIENT_NAME CLIENT_URL CLIENT_SHA SERVER_NAME SERVER_URL SERVER_SHA <"$CACHED"
  if [ -n "$TAG" ] && [ -n "$CLIENT_NAME" ] && [ -n "$CLIENT_URL" ] && [ -n "$CLIENT_SHA" ] &&      [ -n "$SERVER_NAME" ] && [ -n "$SERVER_URL" ] && [ -n "$SERVER_SHA" ]; then
    note "Using the cached release $TAG."
  else
    TAG=""
  fi
fi
if [ -z "$TAG" ]; then
RESOLVED="$(python3 - "${COOP_VERSION:-}" <<'PY'
import json, re, sys, urllib.request, urllib.error
want = sys.argv[1].strip()
API = "https://api.github.com/repos/Bannerlord-Coop-Team/BannerlordCoop/releases/"
OK_HOST = re.compile(r"^https://([a-z0-9.-]+\.)?(github\.com|githubusercontent\.com|r2\.dev)/")
def get(url):
    headers = {"User-Agent": "coop-linux-guide", "Accept": "application/vnd.github+json"}
    tok = __import__("os").environ.get("GITHUB_TOKEN")
    if tok:
        headers["Authorization"] = "Bearer " + tok
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)
try:
    rel = get(API + ("tags/v" + want.lstrip("v") if want else "latest"))
except urllib.error.HTTPError as e:
    if e.code in (403, 429):
        sys.exit("GitHub is rate-limiting this network (HTTP %s). Wait an hour, set GITHUB_TOKEN, or download the files from https://github.com/Bannerlord-Coop-Team/BannerlordCoop/releases." % e.code)
    sys.exit("GitHub answered HTTP %s. Check that the release exists, or download the files from the releases page." % e.code)
except urllib.error.URLError:
    sys.exit("Cannot reach api.github.com. Check your network and try again.")
tag, body, assets = rel.get("tag_name", ""), rel.get("body") or "", rel.get("assets") or []
found = {}
man_url = next((a["browser_download_url"] for a in assets if a["name"] == "manifest.json"), "")
if not man_url:
    m = re.search(r"https://[^\s)\"]+/manifest\.json", body)
    man_url = m.group(0) if m else ""
if man_url:
    try:
        man = get(man_url)
        for key, slot in (("client", "client"), ("windows", "server")):
            if man.get(key):
                found[slot] = (man[key]["name"], man[key]["url"], man[key].get("sha256", ""))
        tag = man.get("tag") or tag
    except Exception:
        pass
for name, url, sha in re.findall(r"\[Download ([^\]]+)\]\((https://[^)]+)\)\s*Size: \d+ bytes\. SHA-256: `([0-9a-f]{64})`", body):
    found.setdefault("server" if "DedicatedServer" in name else "client", (name, url, sha))
for slot in ("client", "server"):
    if slot not in found:
        sys.exit("Could not find the %s download in release %s." % (slot, tag))
    name, url, sha = found[slot]
    if not OK_HOST.match(url) or not re.fullmatch(r"[A-Za-z0-9._-]+", name) or not re.fullmatch(r"[0-9a-f]{64}", sha or ""):
        sys.exit("Refusing the %s download: unexpected host, file name or missing SHA-256." % slot)
print("\t".join([tag, *found["client"], *found["server"]]))
PY
)" || fail "Could not resolve the Co-op release." \
  "The GitHub release metadata could not be read (network, rate limit, or a missing asset)." \
  "Check the network or https://github.com/Bannerlord-Coop-Team/BannerlordCoop/releases, then: $(resume_cmd)"
IFS=$'\t' read -r TAG CLIENT_NAME CLIENT_URL CLIENT_SHA SERVER_NAME SERVER_URL SERVER_SHA <<<"$RESOLVED"
  printf '%s\n' "$RESOLVED" > "$CACHED"
fi

say "Co-op release $TAG"
mkdir -p "$COOP_DIR/downloads"
fetch() {  # fetch NAME URL SHA  (resumes, verifies, retries with backoff, skips when already good)
  local f="$COOP_DIR/downloads/$1" attempt delay action
  if [ -f "$f" ] && printf '%s  %s\n' "$3" "$f" | sha256sum --check --status; then
    note "$1 already downloaded and verified."
    return 0
  fi
  while :; do
    attempt=0
    delay=2
    while [ "$attempt" -lt 5 ]; do
      attempt=$((attempt + 1))
      note "Downloading $1 (attempt $attempt of 5) ..."
      log_line "curl fetch $1 attempt=$attempt (url host only, no token)"
      if curl -fL --retry 2 --retry-delay "$delay" -C - --progress-bar -o "$f.part" "$2"; then
        if [ -f "$f.part" ] && printf '%s  %s\n' "$3" "$f.part" | sha256sum --check --status; then
          mv -f "$f.part" "$f"
          note "$1 verified (SHA-256)."
          return 0
        fi
        note "The download finished but the SHA-256 checksum did not match (attempt $attempt)."
      else
        note "Download attempt $attempt failed."
      fi
      if [ "$attempt" -lt 5 ]; then
        note "Waiting ${delay}s before retrying..."
        sleep "$delay"
        delay=$((delay * 2))
      fi
    done
    action="$(ask_fetch_action)"
    case "$action" in
      retry) note "Retrying $1 from the prompt." ;;
      skip)
        note "Skipping $1. Re-run with --resume to finish this file."
        if [ -n "${SERVER_NAME:-}" ] && [ "$1" = "$SERVER_NAME" ]; then COOP_SKIP_SERVER=1; fi
        return 0
        ;;
      *)
        fail "Download of $1 failed." \
          "The file could not be fetched, or its SHA-256 did not match, after several retries." \
          "Check the network, delete $f.part if it is stuck, then: $(resume_cmd)"
        ;;
    esac
  done
}
fetch "$CLIENT_NAME" "$CLIENT_URL" "$CLIENT_SHA"
if [ "${COOP_SKIP_SERVER:-0}" != 1 ]; then fetch "$SERVER_NAME" "$SERVER_URL" "$SERVER_SHA"; fi
if [ -f "$COOP_DIR/downloads/$CLIENT_NAME" ] && { [ "${COOP_SKIP_SERVER:-0}" = 1 ] || [ -f "$COOP_DIR/downloads/$SERVER_NAME" ]; }; then
  mark_done "downloads"
fi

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

if step_done "firewall"; then
  note "Skipping firewall: already completed. Delete $STEP_DIR/firewall.done to run it again."
else
# ---- 6. firewall ---------------------------------------------------------------
FW_DONE=0
if have firewall-cmd && as_root firewall-cmd --state >/dev/null 2>&1; then
  say "Firewall: firewalld is running - allowing UDP 4200"
  as_root firewall-cmd --permanent --add-port=4200/udp && as_root firewall-cmd --reload && FW_DONE=1
fi
[ "$FW_DONE" = 1 ] || note "No active firewalld found: nothing to open here (check your router or cloud firewall)."

  mark_done "firewall"
fi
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

SUMMARY
COOP_SETUP_EOF
bash "$HOME/coop-setup.sh" "$@"
