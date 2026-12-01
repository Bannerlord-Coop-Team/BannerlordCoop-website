#!/usr/bin/env bash
# Official Bannerlord Coop nightly installer for Linux.
# Line 2 is the marker install.sh launchers validate; keep it byte-identical.
# Same gateway, Discord check, Windows client/server artifacts, and update
# policy as install.ps1. Linux only changes how Steam, 7-Zip, and files work.

set -u

GATEWAY='https://nightly.bannerlordcoop.com'
CLIENT_ARCHIVE_URI="$GATEWAY/v1/artifacts/nightly/Coop.7z"
SERVER_ARCHIVE_URI="$GATEWAY/v1/artifacts/nightly/BannerlordCoop-DedicatedServer-Win64.7z"
MANIFEST_VERSION_HEADER='X-Bannerlord-Coop-Nightly-Version: 2'
MAX_SERVER=8589934592
MAX_BASE=8589934592
MAX_UPDATE=536870912
WANT_CLIENT=0
WANT_SERVER=0
TOKEN=''
MODULES_DIR=''
SERVER_DIR=''

# Current and legacy server executable names, in launcher preference order.
SERVER_TUI=ServerTUI.exe
SERVER_GUI=ServerGUI.exe
LEGACY_LAUNCHER=BannerlordCoopServer.exe
LEGACY_MANAGER=BannerlordCoopServerManager.exe
SERVER_LAUNCHERS=("$SERVER_TUI" "$LEGACY_LAUNCHER")
declare -A SERVER_REPLACEMENTS=(["$LEGACY_LAUNCHER"]="$SERVER_TUI" ["$LEGACY_MANAGER"]="$SERVER_GUI")
SERVER_PROCESSES=("${SERVER_LAUNCHERS[@]}" "$SERVER_GUI" "$LEGACY_MANAGER")
LAUNCHER_MISSING="is missing $SERVER_TUI or $LEGACY_LAUNCHER"
SHARED_FOLDERS=(ClientModules)

pause_at_end() {
    [ "${BANNERLORDCOOP_INSTALLER_LAUNCHER:-}" = 1 ] && return 0
    [ -t 0 ] || return 0
    printf '\nPress Enter to close the installer.'
    read -r _ || true
    printf '\n'
}

die() {
    printf '\nInstallation failed: %s\n' "$1" >&2
    [ -n "${2:-}" ] && printf '%s\n' "$2" >&2
    printf 'If you need help, create a General Help support ticket in our Discord (https://discord.gg/5vJzfz5Zzy) and include this message.\n' >&2
    pause_at_end
    exit 1
}

ask() {
    [ -t 0 ] || die "This installer needs a terminal to confirm what it changes."
    printf '%s [Y/n]: ' "$1"
    read -r answer || return 1
    case "$answer" in
        [Nn]*) return 1 ;;
        *) return 0 ;;
    esac
}

is_hex64() { [ ${#1} -eq 64 ] && [ -z "${1//[0-9a-f]/}" ]; }
is_hex40() { [ ${#1} -eq 40 ] && [ -z "${1//[0-9a-f]/}" ]; }
is_num() { case "${1:-}" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
is_positive() { is_num "$1" && [ "$1" -gt 0 ]; }
# Whether $1 is a whole number from 1 to $2.
in_range() { is_positive "$1" && [ "$1" -le "$2" ]; }

hsize() {
    is_positive "${1:-}" || { printf 'unknown size'; return; }
    awk -v b="$1" 'BEGIN{
        if (b>=1073741824) printf "%.2f GiB", b/1073741824;
        else printf "%.1f MiB", b/1048576
    }'
}

json_get() {
    python3 -c "
import json,sys
data=json.load(sys.stdin)
for key in '''$1'''.split('.'):
    if data is None: break
    if isinstance(data, dict):
        data=data.get(key)
    else:
        data=None
        break
if data is None:
    sys.stdout.write('')
elif isinstance(data, bool):
    sys.stdout.write('true' if data else 'false')
else:
    sys.stdout.write(str(data))
"
}

json_list() {
    python3 -c "
import json,sys
data=json.load(sys.stdin)
for key in '''$1'''.split('.'):
    if data is None: break
    if isinstance(data, dict):
        data=data.get(key)
    else:
        data=None
        break
if not isinstance(data, list):
    raise SystemExit(0)
for item in data:
    if item is None:
        continue
    print(item)
"
}

short_sha() {
    local sha=$1
    [ ${#sha} -le 7 ] && { printf '%s' "$sha"; return; }
    printf '%s' "${sha:0:7}"
}

display_date() {
    python3 - "$1" "$2" <<'PY'
from datetime import datetime, timezone
import sys
release, built = sys.argv[1:3]
if not built:
    print(release)
    raise SystemExit
try:
    from zoneinfo import ZoneInfo
    stamp=datetime.strptime(built.split('.')[0].rstrip('Z'), '%Y-%m-%dT%H:%M:%S').replace(tzinfo=timezone.utc)
    print(stamp.astimezone(ZoneInfo('America/Chicago')).strftime('%Y-%m-%d'))
except Exception:
    print(release)
PY
}

check_client_url() {
    # Match Test-NightlyClientArtifactUri in install.ps1. The immutable URL
    # must identify both this release's commit and its exact archive bytes.
    [ "$CLIENT_URL" = "$CLIENT_ARCHIVE_URI" ] || \
        [ "$CLIENT_URL" = "$GATEWAY/v1/artifacts/nightly/clients/$HEAD_SHA/$CLIENT_SHA/Coop.7z" ] \
        || die "The nightly client release metadata is invalid."
}

token_poll_decision() {
    local status=$1 response=$2 error token token_type
    error=$(json_get error < "$response" 2>/dev/null) || error=''
    if [ "$status" = 200 ]; then
        token=$(json_get access_token < "$response" 2>/dev/null) || token=''
        token_type=$(json_get token_type < "$response" 2>/dev/null) || token_type=''
        if [ "$token_type" = Bearer ] && [[ $token =~ ^[A-Za-z0-9_-]{43}$ ]]; then
            TOKEN=$token
            return 0
        fi
    fi
    # Some proxies turn HTTP 428 into 200 while preserving the pending JSON.
    if [ "$status" = 428 ] || [ "$error" = authorization_pending ]; then
        return 0
    fi
    if [ "$status" = 403 ] || [ "$error" = access_denied ] || [ "$error" = supporter_role_required ]; then
        die "Discord access was denied. The Tester role, a current Patreon, Boosty, or Afdian supporter role, or an active sponsored-account seat is required."
    fi
    if [ "$status" = 409 ] || [ "$error" = already_used ]; then
        die "This Discord verification was already used. Close extra installer windows and run the installer again."
    fi
    if [ "$status" = 400 ] || [ "$status" = 401 ] || [ "$error" = expired_token ] || [ "$error" = invalid_request ]; then
        die "The Discord verification expired. Run the installer again to start a new check."
    fi
    [ "$status" != 200 ] || die "The nightly authorization token is invalid."
    die "Could not check Discord verification (HTTP $status). Run the installer again."
}

check_url() {
    local url=$1 kind=$2 host path
    host=${GATEWAY#https://}
    case "$url" in
        "https://$host/"*) ;;
        *) die "Unexpected server $kind artifact URL." "$url" ;;
    esac
    path=${url#https://$host}
    case "$path" in
        *'?'*|*'#'*) die "Unexpected server $kind artifact URL." "$url" ;;
    esac
    if [ "$kind" = base ]; then
        [[ $path =~ ^/v1/artifacts/windows/base/v1/[0-9a-f]{64}/[0-9a-f]{64}/server-base\.7z$ ]] \
            || die "Unexpected server base artifact URL." "$url"
    else
        [[ $path =~ ^/v1/artifacts/(nightly/windows/updates/[0-9a-f]{40}/[0-9a-f]{40}|release/[0-9]{17,20}/windows/update)/[0-9a-f]{64}/server-update\.7z$ ]] \
            || die "Unexpected server update artifact URL." "$url"
    fi
}

for required in curl python3 sha256sum mktemp stat awk df; do
    command -v "$required" >/dev/null 2>&1 || die "Required command not found: $required" \
        "These are all standard on any distro."
done

EXTRACTOR=''
command -v 7zz >/dev/null 2>&1 && EXTRACTOR=7zz
[ -z "$EXTRACTOR" ] && command -v 7z >/dev/null 2>&1 && EXTRACTOR=7z
[ -z "$EXTRACTOR" ] && command -v bsdtar >/dev/null 2>&1 && EXTRACTOR=bsdtar
[ -n "$EXTRACTOR" ] || die "Need 7zz, 7z, or bsdtar to extract the archives." \
    "Install 7-Zip, p7zip, or libarchive which provides bsdtar."

printf 'BannerlordCoop nightly installer\n'
printf 'This downloads and installs the latest completed Supporter and Tester nightly for you.\n'
printf 'The client and dedicated server are the Windows builds. On Linux they run through Wine or Proton.\n'
printf '\n'
printf 'What would you like to install?\n'
printf '  1. Coop client mod\n'
printf '  2. Windows dedicated server\n'
printf '  3. Both client and dedicated server\n'
while :; do
    printf 'Enter 1, 2, or 3: '
    read -r choice || die "Installation cancelled."
    case "$choice" in
        1) WANT_CLIENT=1; break ;;
        2) WANT_SERVER=1; break ;;
        3) WANT_CLIENT=1; WANT_SERVER=1; break ;;
        *) printf 'Please enter 1, 2, or 3.\n' ;;
    esac
done
printf '\n'

PROGRESS=0
Z_Q=()
if [ -t 2 ]; then
    PROGRESS=1
    if [ "$EXTRACTOR" != bsdtar ] && "$EXTRACTOR" 2>&1 | grep -q 'bs{o|e|p}'; then
        Z_Q=(-bso0 -bsp1)
    fi
fi
BAR_COLS=$( { [ -n "${COLUMNS:-}" ] && printf '%s' "$COLUMNS"; } || tput cols 2>/dev/null || echo 80 )

bar_line() {
    awk -v d="$1" -v t="$2" -v e="$3" -v lbl="$4" -v cols="$BAR_COLS" 'BEGIN{
        if (t <= 0) t = 1
        pct = d * 100 / t; if (pct > 100) pct = 100
        rate = (e > 0) ? d / e : 0
        eta  = (rate > 0) ? (t - d) / rate : 0; if (eta < 0) eta = 0
        hs = (d >= 1073741824) ? sprintf("%.2f GiB", d/1073741824) : sprintf("%.1f MiB", d/1048576)
        rs = (rate >= 1048576) ? sprintf("%.1f MiB/s", rate/1048576) : sprintf("%.0f KiB/s", rate/1024)
        es = sprintf("%02d:%02d", int(eta/60), int(eta)%60)
        left = sprintf("%-24.24s %10s %11s %6s ", lbl, hs, rs, es)
        w = cols - length(left) - 8; if (w < 10) w = 10
        n = int(w * pct / 100)
        s = "["
        for (i = 0; i < w; i++) s = s ((i < n) ? "#" : "-")
        printf "%s%s] %3d%%", left, s, pct
    }'
}

unz() {
    printf 'Extracting %s...\n' "$3"
    mkdir -p "$2"
    if [ "$EXTRACTOR" = bsdtar ]; then
        bsdtar -xf "$1" -C "$2"
    elif [ ${#Z_Q[@]} -gt 0 ]; then
        "$EXTRACTOR" x -y "${Z_Q[@]}" -o"$2" "$1"
    else
        "$EXTRACTOR" x -y -o"$2" "$1" >/dev/null
    fi
}

is_bannerlord_modules() {
    local path=$1 game
    [ "$(basename "$path")" = Modules ] || return 1
    game=$(dirname "$path")
    [ -d "$game/bin/Win64_Shipping_Client" ] && [ -f "$path/Native/SubModule.xml" ]
}

find_modules() {
    local root vdf lib game
    for root in "$HOME/.local/share/Steam" "$HOME/.steam/steam" "$HOME/.steam/root" \
                "$HOME/.var/app/com.valvesoftware.Steam/data/Steam"; do
        [ -d "$root/steamapps" ] || continue
        libs=("$root")
        vdf="$root/steamapps/libraryfolders.vdf"
        if [ -f "$vdf" ]; then
            while IFS= read -r lib; do
                lib=${lib//\\/\/}
                [ -d "$lib" ] && libs+=("$lib")
            done < <(sed -n 's/.*"path"[[:space:]]*"\(.*\)".*/\1/p' "$vdf")
        fi
        for lib in "${libs[@]}"; do
            game="$lib/steamapps/common/Mount & Blade II Bannerlord"
            if is_bannerlord_modules "$game/Modules"; then
                printf '%s' "$game/Modules"
                return 0
            fi
        done
    done
    return 1
}

select_client_path() {
    local found answer path
    found=$(find_modules || true)
    if [ -n "$found" ]; then
        printf 'Bannerlord was found here:\n  %s\n' "$found"
        if ask "Install the Coop client there?"; then
            MODULES_DIR=$found
            return 0
        fi
    fi
    while :; do
        printf 'Enter the full path to your Bannerlord Modules folder (or Q to cancel): '
        read -r answer || die "Installation cancelled."
        case "$answer" in
            [Qq]|[Qq][Uu][Ii][Tt]) die "Installation cancelled." ;;
        esac
        path=${answer%"/"}
        if [ "$(basename "$path")" != Modules ] && [ -d "$path/Modules" ]; then
            path="$path/Modules"
        fi
        if is_bannerlord_modules "$path"; then
            if ask "Install the Coop client into ${path}?"; then
                MODULES_DIR=$path
                return 0
            fi
        else
            printf 'That is not a Bannerlord Modules folder. It must contain Native/SubModule.xml.\n'
        fi
    done
}

# Whether path $1 exists, a dangling symlink included.
exists() { [ -e "$1" ] || [ -L "$1" ]; }

# Resolve the existing parent before checking the target, and leave a linked root visible.
normalize_server_path() {
    python3 -c 'import os, stat, sys
original = sys.argv[1].rstrip("/")
path = original or "/"
while path.endswith("/."):
    path = path[:-2].rstrip("/") or "/"
parent, name = os.path.split(path)
try:
    if not stat.S_ISDIR(os.stat(parent or ".").st_mode):
        sys.exit(f"{parent} is not a folder.")
    if path != original and original:
        os.stat(original)
    target = os.path.join(os.path.realpath(parent or "."), name)
    if name in ("", ".", ".."):
        target = os.path.realpath(target)
    try:
        os.lstat(target)
    except FileNotFoundError:
        pass
except OSError as error:
    sys.exit(f"Could not resolve the server folder. {error}")
if target == "/":
    sys.exit("Choose a server folder below the file system root.")
print(target)' "$1"
}

# The file descriptor holds the lock until the installer exits.
lock_target() {
    local lock status busy="Another installer is already changing $1. Let it finish, then run this one again."
    lock="$(dirname "$1")/.$(basename "$1").installer-lock"
    exec 9>>"$lock" || die "Could not create the installer lock $lock."
    python3 -c 'import fcntl, sys
try:
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(75)'
    status=$?
    case "$status" in
        0) ;;
        75) die "$busy" ;;
        *) die "Could not create the installer lock $lock (lock exit $status)." ;;
    esac
}

# Writes to variable $1 the exe run by a NUL separated command line, past the Wine,
# Proton and Python programs that start it, their options and verbs.
command_program() {
    local arg name context=''
    while IFS= read -r -d '' arg; do
        # Options, --log=path included, never name the program.
        case "$arg" in -*) continue ;; esac
        # wine start's own switches; /d, /node, /affinity and /machine take a value.
        case "$context:${arg,,}" in
            start:/d|start:/node|start:/affinity|start:/machine|start:/progidopen) context=start-value; continue ;;
            start-value:*) context=start; continue ;;
            start:/b|start:/i|start:/l|start:/w|start:/wait|start:/unix|start:/exec|start:/min|start:/max) continue ;;
            start:/low|start:/normal|start:/high|start:/realtime|start:/abovenormal|start:/belownormal) continue ;;
        esac
        name=${arg##*[/\\]}
        name=${name,,}
        case "$context:$name" in
            *:wine|*:wine64|*:wine-preloader|*:wine64-preloader|*:wineloader|*:umu-run|*:python|*:python3|*:python3.*)
                context=host; continue ;;
            *:proton) context=proton; continue ;;
            proton:run|proton:waitforexitandrun|proton:runinprefix) continue ;;
            host:start|host:start.exe) context=start; continue ;;
        esac
        printf -v "$1" '%s' "$name"
        return 0
    done
    return 1
}

# Whether any process runs a SERVER_PROCESSES exe. Fails closed: a process
# folder that is missing or can't be listed stops the install. Tests add a
# fixture folder with BANNERLORDCOOP_INSTALLER_PROC_ROOT; /proc is always read.
server_process_running() {
    local roots=(/proc) root cmdline program wanted
    [ -n "${BANNERLORDCOOP_INSTALLER_PROC_ROOT:-}" ] && roots+=("$BANNERLORDCOOP_INSTALLER_PROC_ROOT")
    for root in "${roots[@]}"; do
        if [ ! -d "$root" ] || [ ! -r "$root" ] || [ ! -x "$root" ]; then
            die "Could not check whether the dedicated server is running: $root can't be read."
        fi
        for cmdline in "$root"/[0-9]*/cmdline; do
            # /proc command lines are regular files; anything else, such as a FIFO, could block.
            [ -f "$cmdline" ] || continue
            [ -r "$cmdline" ] || continue
            command_program program < "$cmdline" 2>/dev/null || continue
            for wanted in "${SERVER_PROCESSES[@]}"; do
                [ "$program" = "${wanted,,}" ] && return 0
            done
        done
    done
    return 1
}

assert_server_stopped() {
    if server_process_running; then
        die "The dedicated server or its manager is running. Close Server TUI and Server GUI before installing an update."
    fi
}

# Shared by the save checks and recovery. Listing or inspecting an unreadable entry must fail.
SAVE_WALK=$(cat <<'PY'
import os, stat, sys
from contextlib import contextmanager

@contextmanager
def save_check():
    try:
        yield
    except OSError as error:
        sys.exit(str(error))

def entry(path):
    try:
        return os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return None

def unreadable(error):
    raise error

def walk(root, *, topdown=True):
    for folder, dirs, files in os.walk(root, topdown=topdown, onerror=unreadable):
        for name in sorted(dirs + files):
            path = os.path.join(folder, name)
            yield path, os.lstat(path)
PY
)

# Stops when the server folder, the previous install or either save tree has a link.
assert_no_linked_saves() {
    local links
    links=$(python3 -c "$SAVE_WALK
$(cat <<'PY'
def is_link(info):
    return info is not None and stat.S_ISLNK(info.st_mode)

with save_check():
    links = []
    for root in sys.argv[1:]:
        if is_link(entry(root)):
            links.append(root)
            continue
        data = os.path.join(root, "server-data")
        info = entry(data)
        if is_link(info):
            links.append(data)
        elif info is not None and stat.S_ISDIR(info.st_mode):
            links.extend(path for path, info in walk(data) if is_link(info))
    print(", ".join(links))
PY
)" "$SERVER_DIR" "$SERVER_DIR.previous") || die "Could not check $SERVER_DIR and $SERVER_DIR.previous for linked folders. The install stopped before replacing the server or clearing the previous install."
    [ -z "$links" ] || die "The updater won't change a server whose saves folder has linked folders or files, so your saves stay safe. Replace the link with the real folder, or update by hand." \
        "Linked: $links"
}

# Prints the Server TUI exe in $1.
server_executable_name() {
    local dir=$1 name
    for name in "${SERVER_LAUNCHERS[@]}"; do
        if [ -f "$dir/$name" ]; then
            printf '%s\n' "$name"
            return 0
        fi
    done
    return 1
}

server_path_available() {
    local path=$1 items
    if exists "$path" && [ ! -d "$path" ] && [ ! -L "$path" ]; then
        printf 'The selected path is a file, not a folder.\n'
        return 1
    fi
    # The link check after locking reports linked server roots, including dangling links.
    [ -d "$path" ] || return 0
    items=$(command ls -A -- "$path") || return 1
    [ -z "$items" ] || server_executable_name "$path" >/dev/null
}

select_server_path() {
    local downloads recommended answer path
    downloads="$HOME/Downloads"
    printf '\nThe dedicated server does not belong inside the Bannerlord game installation.\n'
    if exists "$downloads"; then
        recommended=$(normalize_server_path "$downloads/BannerlordCoop Dedicated Server") || recommended=''
    elif downloads=$(normalize_server_path "$downloads"); then
        # The recommended Downloads folder can be created on a fresh account.
        recommended="$downloads/BannerlordCoop Dedicated Server"
    else
        recommended=''
    fi
    if [ -n "$recommended" ]; then
        if server_path_available "$recommended"; then
            if ask "Install it in the recommended folder?
  $recommended"; then
                SERVER_DIR=$recommended
                return 0
            fi
        else
            printf 'The recommended folder could not be used.\n'
        fi
    fi
    while :; do
        printf 'Enter an empty folder or an existing BannerlordCoop dedicated-server folder (or Q to cancel): '
        read -r answer || die "Installation cancelled."
        case "$answer" in
            [Qq]|[Qq][Uu][Ii][Tt]) die "Installation cancelled." ;;
        esac
        path=$(normalize_server_path "$answer") || continue
        if ! server_path_available "$path"; then
            printf 'Choose an empty folder or an existing BannerlordCoop server installation.\n'
            continue
        fi
        if ask "Install the dedicated server into $path?"; then
            SERVER_DIR=$path
            return 0
        fi
    done
}

printf '\nNightly access verification\n'
printf 'Nightly builds are for Testers, current Patreon, Boosty, or Afdian supporters, and up to 10 Discord accounts sponsored by each eligible member.\n'
printf 'A browser will open so Discord can verify access for this install or update.\n'

sess=$(curl -fsS --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 30 \
    -X POST "$GATEWAY/v1/device/sessions" \
    -H 'Content-Type: application/x-www-form-urlencoded' -d 'client=installer') \
    || die "Could not reach the nightly authorization service."
DEVICE_CODE=$(printf '%s' "$sess" | json_get device_code)
USER_CODE=$(printf '%s' "$sess" | json_get user_code)
VERIFY_URI=$(printf '%s' "$sess" | json_get verification_uri)
INTERVAL=$(printf '%s' "$sess" | json_get interval)
EXPIRES=$(printf '%s' "$sess" | json_get expires_in)
[[ $DEVICE_CODE =~ ^[A-Za-z0-9_-]{43}$ ]] \
    || die "The nightly authorization service returned an invalid response."
case "$USER_CODE" in
    [A-Z2-9][A-Z2-9][A-Z2-9][A-Z2-9]-[A-Z2-9][A-Z2-9][A-Z2-9][A-Z2-9]) ;;
    *) die "The nightly authorization service returned an invalid response." ;;
esac
case "$VERIFY_URI" in
    "$GATEWAY/activate?"*) ;;
    *) die "The nightly authorization service returned an invalid response." ;;
esac
is_num "$INTERVAL" || INTERVAL=3
[ "$INTERVAL" -lt 3 ] && INTERVAL=3
is_num "$EXPIRES" || EXPIRES=600
[ "$EXPIRES" -gt 600 ] && EXPIRES=600
printf 'Verification code: %s\n' "$USER_CODE"
printf 'Opening Discord verification in your browser...\n'
if command -v xdg-open >/dev/null 2>&1; then
    (xdg-open "$VERIFY_URI" >/dev/null 2>&1 &)
fi
printf 'If no browser opens, go to:\n  %s\n' "$VERIFY_URI"

AUTH_WORK=$(mktemp -d "${TMPDIR:-/tmp}/bannerlordcoop-auth-XXXXXX") \
    || die "Cannot create an authorization work directory."
trap 'rm -rf "$AUTH_WORK"' EXIT
deadline=$(( $(date +%s) + EXPIRES ))
while [ "$(date +%s)" -lt "$deadline" ]; do
    sleep "$INTERVAL"
    tf="$AUTH_WORK/token.json"
    st=$(curl -sS --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 30 -o "$tf" -w '%{http_code}' \
        -X POST "$GATEWAY/v1/device/token" \
        -H 'Content-Type: application/x-www-form-urlencoded' \
        --data-urlencode "device_code=$DEVICE_CODE") \
        || die "Could not reach the nightly authorization service."
    token_poll_decision "$st" "$tf"
    rm -f "$tf"
    [ -z "$TOKEN" ] || break
done
[ -n "$TOKEN" ] || die "Discord verification timed out. Run the installer again when you are ready to authorize it."
printf 'Nightly access verified.\n'

AUTH=(-H "Authorization: Bearer $TOKEN")
MANIFEST_URI="$GATEWAY/v1/manifests/release"
printf 'Checking the latest completed nightly release...\n'
mf="$AUTH_WORK/manifest.json"
st=$(curl -sS --max-time 60 "${AUTH[@]}" -H "$MANIFEST_VERSION_HEADER" -o "$mf" -w '%{http_code}' "$MANIFEST_URI")
if [ "$st" != 200 ]; then
    rm -f "$mf"
    if [ "$st" = 404 ]; then
        if [ "$WANT_SERVER" = 0 ]; then
            die "No Patron client nightly has been published yet. Wait for the next completed nightly build, then run the installer again."
        fi
        die "No matched Patron client and dedicated-server nightly has been published yet. Wait for the next completed nightly build, then run the installer again."
    fi
    die "Could not read the release manifest (HTTP $st)."
fi

REL_DATE=$(json_get releaseDate < "$mf")
BUILT_AT=$(json_get builtAt < "$mf")
HEAD_SHA=$(json_get headSha < "$mf")
MAN_VER=$(json_get version < "$mf")
MAN_KIND=$(json_get kind < "$mf")
CLIENT_URL=$(json_get client.publicUrl < "$mf")
CLIENT_SHA=$(json_get client.sha256 < "$mf")
CLIENT_BYTES=$(json_get client.bytes < "$mf")
CLIENT_NAME=$(json_get client.fileName < "$mf")
FULL_URL=$(json_get server.publicUrl < "$mf")
FULL_SHA=$(json_get server.sha256 < "$mf")
FULL_BYTES=$(json_get server.bytes < "$mf")
FULL_NAME=$(json_get server.fileName < "$mf")
SERVER_SHA=$(json_get serverSha < "$mf")
CLIENT_RUN_ID=$(json_get clientRunId < "$mf")
SERVER_RUN_ID=$(json_get serverRunId < "$mf")
CONTAINER_REPOSITORY=$(json_get container.repository < "$mf")
CONTAINER_DIGEST=$(json_get container.manifestDigest < "$mf")
CONTAINER_DIGEST_REFERENCE=$(json_get container.digestReference < "$mf")
CONTAINER_IMMUTABLE_REFERENCE=$(json_get container.immutableReference < "$mf")
INC_VER=$(json_get server.incremental.version < "$mf")
INC_LAYOUT=$(json_get server.incremental.layout < "$mf")
INC_FP=$(json_get server.incremental.baseFingerprint < "$mf")
BASE_URL=$(json_get server.incremental.base.publicUrl < "$mf")
BASE_SHA=$(json_get server.incremental.base.sha256 < "$mf")
BASE_BYTES=$(json_get server.incremental.base.bytes < "$mf")
BASE_NAME=$(json_get server.incremental.base.fileName < "$mf")
UPD_URL=$(json_get server.incremental.update.publicUrl < "$mf")
UPD_SHA=$(json_get server.incremental.update.sha256 < "$mf")
UPD_BYTES=$(json_get server.incremental.update.bytes < "$mf")
UPD_NAME=$(json_get server.incremental.update.fileName < "$mf")
COMPAT_FPS=$(json_list server.incremental.compatibleBaseFingerprints < "$mf")
rm -f "$mf"

case "$MAN_VER" in
    1|2) ;;
    *) die "The nightly release manifest is invalid." ;;
esac
if [ "$MAN_VER" = 2 ]; then
    [ "$MAN_KIND" = bannerlordcoop-nightly-publication ] || die "The nightly release manifest is invalid."
fi
case "$REL_DATE" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;;
    *) die "The nightly release manifest is invalid." ;;
esac
is_hex40 "$HEAD_SHA" || die "The nightly release manifest is invalid."
if [ "$MAN_VER" = 2 ]; then
    is_hex40 "$SERVER_SHA" || die "The nightly release manifest is invalid."
    is_num "$CLIENT_RUN_ID" || die "The nightly release manifest is invalid."
    is_num "$SERVER_RUN_ID" || die "The nightly release manifest is invalid."
    CONTAINER_REPOSITORY_EXPECTED='ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server'
    [ "$CONTAINER_REPOSITORY" = "$CONTAINER_REPOSITORY_EXPECTED" ] || die "The nightly container publication identity is invalid."
    [[ $CONTAINER_DIGEST =~ ^sha256:[0-9a-f]{64}$ ]] || die "The nightly container publication identity is invalid."
    [ "$CONTAINER_DIGEST_REFERENCE" = "$CONTAINER_REPOSITORY_EXPECTED@$CONTAINER_DIGEST" ] || die "The nightly container publication identity is invalid."
    EXPECTED_IMMUTABLE="$CONTAINER_REPOSITORY_EXPECTED:nightly-${SERVER_SHA:0:12}-${HEAD_SHA:0:12}-${CONTAINER_DIGEST:7}"
    [ "$CONTAINER_IMMUTABLE_REFERENCE" = "$EXPECTED_IMMUTABLE" ] || die "The nightly container publication identity is invalid."
fi
printf 'Latest nightly: %s (%s)\n' "$(display_date "$REL_DATE" "$BUILT_AT")" "$(short_sha "$HEAD_SHA")"

check_client_url
is_hex64 "$CLIENT_SHA" || die "The nightly client release metadata is invalid."
is_positive "$CLIENT_BYTES" || die "The nightly client release metadata is invalid."
[[ $CLIENT_NAME =~ ^[A-Za-z0-9][A-Za-z0-9\ ._-]{0,199}\.7z$ ]] \
    || die "The nightly client release metadata is invalid."

if [ "$MAN_VER" = 1 ]; then
    [ "$FULL_URL" = "$SERVER_ARCHIVE_URI" ] || die "The nightly server release metadata is invalid."
else
    [ "$FULL_URL" = "$GATEWAY/v1/artifacts/nightly/windows/full/$HEAD_SHA/$SERVER_SHA/$FULL_SHA/BannerlordCoop-DedicatedServer-Win64.7z" ] \
        || die "The nightly server release metadata is invalid."
fi
is_hex64 "$FULL_SHA" || die "The nightly server release metadata is invalid."
in_range "$FULL_BYTES" "$MAX_SERVER" || die "The nightly server release metadata is invalid."
[[ $FULL_NAME =~ ^[A-Za-z0-9][A-Za-z0-9\ ._-]{0,199}\.7z$ ]] \
    || die "The nightly server release metadata is invalid."
if [ -z "$INC_LAYOUT" ] || [ -z "$INC_FP" ]; then
    die "The incremental Windows server release metadata is invalid."
fi
[ "$INC_LAYOUT" = base-overlay-v1 ] || die "The incremental Windows server release metadata is invalid."
[ "$INC_VER" = 1 ] || die "The incremental Windows server release metadata is invalid."
is_hex64 "$INC_FP" || die "The incremental Windows server release metadata is invalid."
compat_count=0
seen=''
while IFS= read -r fp; do
    [ -n "$fp" ] || continue
    is_hex64 "$fp" || die "The incremental Windows server compatibility metadata is invalid."
    case "$seen" in
        *"|$fp|"*) die "The incremental Windows server compatibility metadata is invalid." ;;
    esac
    seen="$seen|$fp|"
    compat_count=$((compat_count + 1))
done <<EOF
$COMPAT_FPS
EOF
[ "$compat_count" -le 16 ] || die "The incremental Windows server compatibility metadata is invalid."
check_url "$BASE_URL" base
check_url "$UPD_URL" update
is_hex64 "$BASE_SHA" || die "The incremental Windows server release metadata is invalid."
is_hex64 "$UPD_SHA" || die "The incremental Windows server release metadata is invalid."
in_range "$BASE_BYTES" "$MAX_BASE" || die "The incremental Windows server base metadata is invalid."
in_range "$UPD_BYTES" "$MAX_UPDATE" || die "The incremental Windows server update metadata is invalid."
[[ $BASE_NAME =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.7z$ ]] \
    || die "The incremental Windows server base metadata is invalid."
[[ $UPD_NAME =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.7z$ ]] \
    || die "The incremental Windows server update metadata is invalid."

[ "$WANT_CLIENT" = 1 ] && select_client_path
[ "$WANT_SERVER" = 1 ] && select_server_path

printf '\nReady to install:\n'
[ "$WANT_CLIENT" = 1 ] && printf '  Client: %s/Coop\n' "$MODULES_DIR"
[ "$WANT_SERVER" = 1 ] && printf '  Dedicated server: %s\n' "$SERVER_DIR"
ask "Continue with the installation?" || die "Installation cancelled."

WORK=''
ROLLBACK=''
# Warn only while a partial update might still need its backup.
ROLLBACK_ON_EXIT=delete
# The old install while it is moved aside during a publish.
MOVED_ASIDE=''
on_exit() {
    rm -rf "$AUTH_WORK" "$WORK"
    case "$ROLLBACK_ON_EXIT" in
        delete) [ -z "$ROLLBACK" ] || rm -rf "$ROLLBACK" ;;
        warn)
            printf '\nThe server update stopped part way. Your previous server files are kept in %s. Copy them back into %s before you start the server.\n' "$ROLLBACK" "$SERVER_DIR" >&2
            ;;
        reported) ;; # Keep the backup, whose location was already printed.
    esac
    if [ -n "$MOVED_ASIDE" ] && exists "$MOVED_ASIDE"; then
        printf '\nThe install stopped part way. Your previous install is kept at %s.\n' "$MOVED_ASIDE" >&2
    fi
}
trap on_exit EXIT

if [ "$WANT_SERVER" = 1 ]; then
    mkdir -p "$(dirname "$SERVER_DIR")" || die "Could not create $(dirname "$SERVER_DIR")."
    lock_target "$SERVER_DIR"
    assert_server_stopped
    # Before any download, so a server with linked save folders is left exactly as it is.
    assert_no_linked_saves
fi

WORK_BASE=''
[ "$WANT_SERVER" = 1 ] && WORK_BASE=$(dirname "$SERVER_DIR")
[ -z "$WORK_BASE" ] && [ "$WANT_CLIENT" = 1 ] && WORK_BASE=$MODULES_DIR
[ -n "$WORK_BASE" ] && mkdir -p "$WORK_BASE" 2>/dev/null
[ -n "$WORK_BASE" ] && WORK=$(mktemp -d "$WORK_BASE/.bannerlordcoop-installer-XXXXXX" 2>/dev/null || true)
# The server stage must sit beside the server folder, so publishing it is a rename on one file system.
if [ -z "$WORK" ] && [ "$WANT_SERVER" = 1 ]; then
    die "Could not create a work folder in $WORK_BASE." "The installer needs to write there, beside the server folder."
fi
[ -n "$WORK" ] || WORK=$(mktemp -d "${TMPDIR:-/tmp}/bannerlordcoop-installer-XXXXXX") \
    || die "Cannot create a work directory."

need_space() {
    local want=$1 path=$2 what=$3 parent avail
    [ "$want" -gt 0 ] || return 0
    while [ ! -d "$path" ]; do
        parent=$(dirname "$path")
        [ "$parent" = "$path" ] && break
        path=$parent
    done
    avail=$(df -PB1 "$path" 2>/dev/null | awk 'NR==2{print $4}')
    is_num "${avail:-}" || return 0
    [ "$avail" -ge "$want" ] || die "There is not enough space on the disk." \
        "Free up about $(hsize $(( want - avail ))) in $path before installing $what."
}
[ "$WANT_CLIENT" = 1 ] && need_space $(( CLIENT_BYTES * 3 )) "$MODULES_DIR" "the client mod"
[ "$WANT_SERVER" = 1 ] && {
    if [ -n "$INC_LAYOUT" ]; then need_space $(( (BASE_BYTES + UPD_BYTES) * 5 / 2 )) "$(dirname "$SERVER_DIR")" "the dedicated server"
    else need_space $(( FULL_BYTES * 5 / 2 )) "$(dirname "$SERVER_DIR")" "the dedicated server"
    fi
}

get() {
    local url=$1 dest=$2 expected=$3 hash=$4 label=$5
    is_hex64 "$hash" || die "Refusing to download $label: no valid sha256 to check it against."
    is_positive "$expected" || die "Refusing to download $label: no valid size."
    if [ "$PROGRESS" = 1 ]; then
        curl -fsS --proto '=https' --tlsv1.2 --max-time 14400 \
            --max-filesize "$expected" "${AUTH[@]}" -o "$dest" "$url" &
        local cp=$! t0 elapsed
        t0=$(date +%s)
        while kill -0 "$cp" 2>/dev/null; do
            elapsed=$(( $(date +%s) - t0 ))
            printf '\r%s' "$(bar_line "$(stat -c%s "$dest" 2>/dev/null || echo 0)" "$expected" "$elapsed" "$label")" >&2
            sleep 0.2
        done
        wait "$cp" || { printf '\n' >&2; die "Download failed: $label"; }
        elapsed=$(( $(date +%s) - t0 ))
        printf '\r%s\n' "$(bar_line "$expected" "$expected" "$elapsed" "$label")" >&2
    else
        printf 'Downloading %s (%s). This may take a while...\n' "$label" "$(hsize "$expected")"
        curl -fsS --proto '=https' --tlsv1.2 --max-time 14400 \
            --max-filesize "$expected" "${AUTH[@]}" -o "$dest" "$url" || die "Download failed: $label"
    fi
    printf 'Verifying %s...\n' "$label"
    local got sum
    got=$(stat -c%s "$dest")
    [ "$got" = "$expected" ] || die "$label download was incomplete."
    sum=$(sha256sum "$dest" | cut -d' ' -f1)
    [ "$sum" = "$hash" ] || die "$label did not match the published SHA-256 hash. The nightly may still be updating; try again shortly."
    printf 'Downloaded %s.\n' "$label"
}

write_state() {
    python3 - "$1/.bannerlordcoop-install.json" "$INC_FP" "$2" "$UPD_SHA" <<'PY'
import datetime, json, os, sys
path, fingerprint, base, update = sys.argv[1:5]
temporary = path + ".new"
with open(temporary, "w", encoding="utf-8") as handle:
    json.dump({
        "version": 1,
        "baseFingerprint": fingerprint,
        "baseSha256": base,
        "updateSha256": update,
        "installedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }, handle)
    handle.write("\n")
    handle.flush()
    os.fsync(handle.fileno())
os.replace(temporary, path)
PY
}

read_state() {
    local path=$1
    [ -f "$path" ] || return 1
    python3 - "$path" <<'PY'
import json,re,sys
try:
    data=json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    raise SystemExit(1)
hex64=re.compile(r"^[0-9a-f]{64}$")
if data.get("version") != 1 or not hex64.match(str(data.get("baseFingerprint",""))) \
        or not hex64.match(str(data.get("baseSha256",""))) \
        or not hex64.match(str(data.get("updateSha256",""))):
    raise SystemExit(1)
print(data["baseFingerprint"])
print(data["baseSha256"])
print(data["updateSha256"])
PY
}

# Removes path $1 and fails when anything of it is left.
clear_path() {
    rm -rf "$1"
    ! exists "$1"
}

# Renames $1 to exactly $2, never into a folder already at $2.
move_exact() {
    exists "$2" && return 1
    mv -T -n "$1" "$2" && ! exists "$1"
}

assert_stage() {
    local root=$1 required
    server_executable_name "$root" >/dev/null || { printf 'The server release %s.\n' "$LAUNCHER_MISSING" >&2; return 1; }
    for required in \
        "engine/bin/Win64_Shipping_Server/TaleWorlds.Starter.DotNetCore.dll" \
        "engine/Modules/Native/SubModule.xml" \
        "engine/Modules/Coop/SubModule.xml" \
        "engine/Modules/Coop/bin/Win64_Shipping_Server/Coop.Core.dll" \
        "engine/Modules/DedicatedServer.Windows/SubModule.xml" \
        "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Windows.dll"
    do
        [ -e "$root/$required" ] || { printf 'The server release is missing %s.\n' "$required" >&2; return 1; }
    done
}

# Whether folder $1 holds a whole server: a non-empty launcher and every file
# assert_stage checks. Windows full archive installs have no marker, so it is not needed.
server_install_complete() {
    local launcher
    launcher=$(server_executable_name "$1") || return 1
    [ -s "$1/$launcher" ] || return 1
    assert_stage "$1" 2>/dev/null
}

# Stop when an unfinished publish may have left the only saves in the previous install.
assert_no_stranded_install() {
    local previous
    server_install_complete "$SERVER_DIR" && return 0
    for previous in "$SERVER_DIR.previous" "$SERVER_DIR".replacing.*; do
        exists "$previous" || continue
        if ! exists "$SERVER_DIR"; then
            die "The server folder $SERVER_DIR is missing, but an earlier install left your previous server at $previous." \
                "Move it back to $SERVER_DIR, then run the installer again."
        fi
        die "The server folder $SERVER_DIR holds no complete server, and an earlier install left your previous server at $previous." \
            "Neither is changed. Keep the saves you need from both server-data folders, remove the folder you don't need, then run the installer again."
    done
}

# Copies into stage $1 the entries players added to each SHARED_FOLDERS folder
# of the current install that the stage does not ship.
carry_shared_entries() {
    local stage=$1 shared child name
    for shared in "${SHARED_FOLDERS[@]}"; do
        [ -d "$SERVER_DIR/$shared" ] || continue
        for child in "$SERVER_DIR/$shared"/* "$SERVER_DIR/$shared"/.[!.]*; do
            exists "$child" || continue
            name=${child##*/}
            exists "$stage/$shared/$name" && continue
            { mkdir -p "$stage/$shared" && cp -a "$child" "$stage/$shared/$name"; } \
                || die "Could not keep $shared/$name from your current install."
        done
    done
}

# Prints $1, or $1.<n> for the first n that no file, folder or link has yet.
free_path() {
    local path=$1 n=0
    while exists "$path"; do
        n=$((n + 1))
        path="$1.$n"
    done
    printf '%s' "$path"
}

# Moves stage $1 into $2, restoring the install moved to $3 if the publish fails.
publish_staged_directory() {
    local src=$1 dst=$2 old=$3
    if ! move_exact "$src" "$dst"; then
        MOVED_ASIDE=''
        # Whatever is at $dst now is never removed: it may not be the installer's.
        if exists "$dst"; then
            [ -n "$old" ] || die "Could not publish to $dst, because something is already there."
            die "Could not publish to $dst, and the old install could not be moved back because something is there." \
                "Your previous install is kept at $old. Check $dst, then move the one you want to $dst."
        fi
        if [ -n "$old" ] && ! move_exact "$old" "$dst"; then
            die "Could not publish to $dst, and the old install could not be moved back." \
                "It is kept at $old. Move it back to $dst before you use it."
        fi
        die "Could not publish to $dst."
    fi
    MOVED_ASIDE=''
}

publish_dir() {
    local src=$1 dst=$2 old=''
    mkdir -p "$(dirname "$dst")" || die "Could not create $(dirname "$dst")."
    if [ -d "$dst" ]; then
        old=$(free_path "$dst.replacing.$$")
        MOVED_ASIDE=$old
        move_exact "$dst" "$old" || die "Could not move the old install aside." "$dst"
    fi
    publish_staged_directory "$src" "$dst" "$old"
    [ -z "$old" ] || rm -rf "$old"
}

# Renames the previous install's save tree into the live tree before pruning exact duplicates.
recover_server_data() {
    local previous=$1
    if ! python3 -c "$SAVE_WALK
$(cat <<'PY'
from contextlib import ExitStack

def open_save(active, relative, stack):
    # Open each component without following links, including the server and its save root.
    flags = os.O_RDONLY | os.O_NOFOLLOW
    folder = os.open(os.path.dirname(active), flags | os.O_DIRECTORY)
    stack.callback(os.close, folder)
    parts = [os.path.basename(active), *relative.split(os.sep)]
    for name in parts[:-1]:
        info = entry_at(folder, name)
        if info is None or not stat.S_ISDIR(info.st_mode):
            return None, None
        folder = os.open(name, flags | os.O_DIRECTORY, dir_fd=folder)
        stack.callback(os.close, folder)
    name = parts[-1]
    info = entry_at(folder, name)
    if info is None or not stat.S_ISREG(info.st_mode):
        return None, None
    fd = os.open(name, flags | os.O_NONBLOCK, dir_fd=folder)
    handle = stack.enter_context(os.fdopen(fd, 'rb'))
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        raise OSError(f'A file changed type in the server saves at {relative}.')
    return handle, folder

def entry_at(folder, name):
    try:
        info = os.stat(name, dir_fd=folder, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode):
        raise OSError(f'A linked path appeared in the server saves at {name}.')
    return info

def same_bytes(saved, live):
    while True:
        chunk = saved.read(65536)
        if chunk != live.read(65536):
            return False
        if not chunk:
            return True

def prune_duplicate(path, recovered, active):
    relative = os.path.relpath(path, recovered)
    target = os.path.join(active, relative)
    outside_recovered_tree = os.path.commonpath((recovered, target)) != recovered
    with ExitStack() as stack:
        saved, saved_folder = open_save(active, os.path.relpath(path, active), stack)
        if saved is None:
            raise OSError(f'The recovered save at {path} could not be found.')
        if not outside_recovered_tree:
            return False
        live, live_folder = open_save(active, relative, stack)
        if live is None:
            return False
        saved_info = os.fstat(saved.fileno())
        live_info = os.fstat(live.fileno())
        if os.path.samestat(saved_info, live_info) or saved_info.st_size != live_info.st_size:
            return False
        if not same_bytes(saved, live):
            return False
        # Check that the live name still points to the file we compared.
        current = entry_at(live_folder, os.path.basename(relative))
        if current is None or not os.path.samestat(current, live_info):
            return False
        name = os.path.basename(path)
        current_saved = entry_at(saved_folder, name)
        if current_saved is None or not os.path.samestat(current_saved, saved_info):
            raise OSError(f'The recovered save at {path} changed during recovery.')
        os.unlink(name, dir_fd=saved_folder)
        return True

source, active, timestamp = sys.argv[1:]
with save_check():
    info = entry(source)
if info is None:
    sys.exit(0)
if not stat.S_ISDIR(info.st_mode):
    sys.exit(f'{source} is not a folder.')

base = os.path.join(active, f'recovered-{timestamp}')
recovered = base
try:
    os.makedirs(active, exist_ok=True)
    suffix = 0
    while True:
        try:
            os.mkdir(recovered)
            break
        except FileExistsError:
            suffix += 1
            recovered = f'{base}.{suffix}'
    try:
        # Replace only the empty folder we reserved, without a cross volume copy.
        os.rename(source, recovered)
    except OSError:
        try:
            os.rmdir(recovered)
        except OSError as cleanup_error:
            print(cleanup_error, file=sys.stderr)
        raise
except OSError as error:
    sys.exit(f'Could not move the saves from the previous install at {source} to {recovered}. '
             f'The previous install stays. {error}')
try:
    carried = 0
    for path, info in walk(recovered, topdown=False):
        if stat.S_ISDIR(info.st_mode) and not os.listdir(path):
            os.rmdir(path)
        if not stat.S_ISREG(info.st_mode):
            continue
        if not prune_duplicate(path, recovered, active):
            carried += 1
    if not os.listdir(recovered):
        os.rmdir(recovered)
    if carried:
        print(f'Kept {carried} file(s) from {source} in {recovered}. Your current saves are not changed.')
except OSError as error:
    sys.exit(f'The moved saves are in {recovered}. {error}')
PY
)" "$previous/server-data" "$SERVER_DIR/server-data" "$(date +%Y%m%d-%H%M%S)"
    then
        die "Could not finish keeping the saves from the previous install."
    fi
}

# Replaces the server, carrying the live saves and shared entries into the stage.
publish_server_stage() {
    local stage=$1 previous="$SERVER_DIR.previous"
    assert_no_stranded_install
    assert_server_stopped
    # Players can add linked saves during the download, so check again before moving them.
    assert_no_linked_saves
    recover_server_data "$previous"
    if [ -d "$SERVER_DIR/server-data" ]; then
        mkdir -p "$stage/server-data"
        cp -a "$SERVER_DIR/server-data/." "$stage/server-data/" \
            || die "Could not preserve server-data (your saves and config)."
    fi
    carry_shared_entries "$stage"
    write_state "$stage" "$BASE_SHA" || die "The install marker could not be written."
    assert_server_stopped
    # A save tree that reappeared during staging has not been recovered.
    python3 -c "$SAVE_WALK
with save_check():
    sys.exit(1 if entry(sys.argv[1]) is not None else 0)" "$previous/server-data" \
        || die "$previous/server-data appeared or could not be checked while the installer worked. The previous install stays." \
            "Run the installer again."
    # The server is stopped and nothing writes to the previous install during staging.
    clear_path "$previous" \
        || die "Could not clear the previous install at $previous. Close anything using it and run the installer again."
    move_stage_into_place "$SERVER_DIR" "$stage" "$previous"
}

move_stage_into_place() {
    local server=$1 stage=$2 previous=$3 old=''
    if exists "$previous"; then
        die "$previous appeared while the installer worked. The previous install stays."
    fi
    if exists "$server"; then
        MOVED_ASIDE=$previous
        if ! move_exact "$server" "$previous"; then
            MOVED_ASIDE=''
            die "Could not move the server to $previous. Check whether the previous install appeared while the installer worked."
        fi
        old=$previous
    fi
    publish_staged_directory "$stage" "$server" "$old"
}

fingerprint_matches() {
    local installed=$1
    [ "$installed" = "$INC_FP" ] && return 0
    while IFS= read -r fp; do
        [ "$installed" = "$fp" ] && return 0
    done <<EOF
$COMPAT_FPS
EOF
    return 1
}

install_client() {
    printf '\nInstalling the Coop client mod...\n'
    get "$CLIENT_URL" "$WORK/Coop.7z" "$CLIENT_BYTES" "$CLIENT_SHA" "Coop client"
    unz "$WORK/Coop.7z" "$WORK/client-stage" "Coop client" || die "Could not extract the client archive."
    local staged="$WORK/client-stage/Coop"
    [ -f "$staged/SubModule.xml" ] && [ -f "$staged/bin/Win64_Shipping_Client/Coop.Core.dll" ] \
        || die "The client archive does not contain a valid Coop module."
    printf 'Removing the old Coop client from %s/Coop...\n' "$MODULES_DIR"
    publish_dir "$staged" "$MODULES_DIR/Coop"
    printf 'Client installed: %s/Coop\n' "$MODULES_DIR"
}

is_shared_folder() {
    local shared
    for shared in "${SHARED_FOLDERS[@]}"; do
        [ "$1" = "$shared" ] && return 0
    done
    return 1
}

# Sets UPDATE_OWNED to the server paths update stage $1 replaces in server folder $2, as
# Get-ServerUpdateOwnedPaths does on Windows.
server_update_owned_paths() {
    local stage=$1 server=$2 launcher
    launcher=$(server_executable_name "$stage") || die "The server update $LAUNCHER_MISSING."
    local required=(
        "$launcher"
        "engine/Modules/Coop"
        "engine/Modules/DedicatedServer.Windows/SubModule.xml"
        "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Windows.dll"
        "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Core.dll"
        "engine/bin/Win64_Shipping_Server/DedicatedServer.Core.dll"
        "release-info.txt"
    )
    local optional=(
        "engine/bin/Win64_Shipping_Server/TaleWorlds.Starter.DotNetCore.deps.json"
        "engine/bin/Win64_Shipping_Server/System.Diagnostics.DiagnosticSource.dll"
        "engine/bin/Win64_Shipping_Server/System.Threading.Channels.dll"
        "engine/bin/Win64_Shipping_Server/System.Collections.Immutable.dll"
        "engine/bin/Win64_Shipping_Server/System.Text.Json.dll"
        "engine/bin/Win64_Shipping_Server/System.Reflection.Metadata.dll"
        "engine/bin/Win64_Shipping_Server/System.Text.Encoding.CodePages.dll"
        "engine/bin/Win64_Shipping_Server/System.IO.Pipelines.dll"
        "engine/bin/Win64_Shipping_Server/System.Text.Encodings.Web.dll"
        "engine/bin/Win64_Shipping_Server/Microsoft.Bcl.AsyncInterfaces.dll"
        "engine/bin/Win64_Shipping_Server/default_new_game.sav"
        "server-data/Game Saves/default_new_game.sav"
        "server-data/mod-config.json"
    )
    local relative
    for relative in "${required[@]}"; do
        [ -e "$stage/$relative" ] || die "The server update is missing $relative."
    done
    UPDATE_OWNED=("${required[@]}")
    for relative in "${optional[@]}"; do
        [ -e "$stage/$relative" ] && UPDATE_OWNED+=("$relative")
    done
    # The rest of the update's top level is release owned too, Server GUI and
    # its runtime among it, so the manager updates together with the launcher.
    local entry child
    for entry in "$stage"/* "$stage"/.[!.]*; do
        exists "$entry" || continue
        relative=${entry##*/}
        case "$relative" in
            engine|server-data|.bannerlordcoop*|"$launcher"|release-info.txt) continue ;;
        esac
        if is_shared_folder "$relative" && [ -d "$entry" ]; then
            for child in "$entry"/* "$entry"/.[!.]*; do
                exists "$child" && UPDATE_OWNED+=("$relative/${child##*/}")
            done
            continue
        fi
        UPDATE_OWNED+=("$relative")
    done
    # A release from before the rename leaves the newer build's exes stale, and
    # the current launcher would win over the one it ships, so both exes go.
    if [ "$launcher" = "$LEGACY_LAUNCHER" ]; then
        for relative in "${SERVER_REPLACEMENTS[$LEGACY_LAUNCHER]}" "${SERVER_REPLACEMENTS[$LEGACY_MANAGER]}"; do
            exists "$stage/$relative" && continue
            exists "$server/$relative" && UPDATE_OWNED+=("$relative")
        done
    fi
}
UPDATE_OWNED=()

# Matches BannerlordCoop.DedicatedServer/source/DedicatedServer.Windows.Launcher/LegacyExes.cs.
# Keep the old launcher until a whole Server GUI replaces the old manager.
retire_renamed_exes() {
    local root=$1 stage=$2
    local launcher=${SERVER_REPLACEMENTS[$LEGACY_LAUNCHER]} manager=${SERVER_REPLACEMENTS[$LEGACY_MANAGER]}
    [ -f "$stage/$launcher" ] || return 0
    [ -f "$root/$launcher" ] || return 0
    if [ -f "$root/$LEGACY_MANAGER" ]; then
        [ -f "$stage/$manager" ] || return 0
        [ -f "$root/$manager" ] || return 0
        local installed staged
        if ! installed=$(sha256sum 2>&1 < "$root/$manager"); then
            printf 'Kept the old exes because the installer could not hash %s. %s\n' "$root/$manager" "$installed" >&2
            return 0
        fi
        if ! staged=$(sha256sum 2>&1 < "$stage/$manager"); then
            printf 'Kept the old exes because the installer could not hash %s. %s\n' "$stage/$manager" "$staged" >&2
            return 0
        fi
        [ "$installed" = "$staged" ] || return 0
        if ! rm -f "$root/$LEGACY_MANAGER"; then
            printf 'Could not remove the old %s; Server TUI removes it when it starts.\n' "$LEGACY_MANAGER"
            return 0
        fi
    fi
    if [ -f "$root/$LEGACY_LAUNCHER" ] && ! rm -f "$root/$LEGACY_LAUNCHER"; then
        printf 'Could not remove the old %s; Server TUI removes it when it starts.\n' "$LEGACY_LAUNCHER"
    fi
}

# Puts each server path in $@ back from the rollback copy, removing whatever
# the update left there first. Fails when any could not be restored.
restore_owned() {
    local relative failed=0
    for relative in "$@"; do
        if ! clear_path "$SERVER_DIR/$relative"; then
            failed=1
            continue
        fi
        exists "$ROLLBACK/$relative" || continue
        { mkdir -p "$SERVER_DIR/$(dirname "$relative")" && \
            cp -a "$ROLLBACK/$relative" "$SERVER_DIR/$relative"; } || failed=1
    done
    return "$failed"
}

# Rolls back the paths in $@ and stops. When any could not be restored, the
# rollback folder beside the server stays and the message names it.
fail_update() {
    if restore_owned "$@"; then
        ROLLBACK_ON_EXIT=delete
        die "The server update failed and was rolled back."
    fi
    ROLLBACK_ON_EXIT=reported
    die "The server update failed and could not be fully rolled back." \
        "Your previous server files are kept in $ROLLBACK. Copy them back into $SERVER_DIR before you start the server."
}

# Replaces the paths update stage $1 owns in the server folder, backed up first
# and rolled back on any failure, then writes the marker for base $2.
overlay_owned() {
    local stage=$1 installed_base=$2 relative
    server_update_owned_paths "$stage" "$SERVER_DIR"
    local owned=("${UPDATE_OWNED[@]}")
    ROLLBACK=$(mktemp -d "$(dirname "$SERVER_DIR")/.bannerlordcoop-rollback-XXXXXX") \
        || die "Could not create a rollback folder beside $SERVER_DIR."
    for relative in "${owned[@]}"; do
        exists "$SERVER_DIR/$relative" || continue
        mkdir -p "$ROLLBACK/$(dirname "$relative")"
        cp -a "$SERVER_DIR/$relative" "$ROLLBACK/$relative" \
            || die "Could not back up $relative before updating."
    done
    assert_server_stopped
    # From the first change until the commit or a whole rollback, the rollback copy stays.
    ROLLBACK_ON_EXIT=warn
    local applied=()
    for relative in "${owned[@]}"; do
        if [ "$relative" = "server-data/mod-config.json" ] && [ -f "$SERVER_DIR/$relative" ]; then
            continue
        fi
        # Include the current target before any destructive operation, just as
        # Windows does: a failed copy may already have removed or changed it.
        applied+=("$relative")
        # A target that did not fully go would take the copy inside it.
        if ! clear_path "$SERVER_DIR/$relative"; then
            printf 'Could not remove the old %s. Close anything using it and run the installer again.\n' "$relative" >&2
            fail_update "${applied[@]}"
        fi
        exists "$stage/$relative" || continue
        if ! { mkdir -p "$SERVER_DIR/$(dirname "$relative")" && \
            cp -a "$stage/$relative" "$SERVER_DIR/$relative"; }; then
            fail_update "${applied[@]}"
        fi
    done
    if ! assert_stage "$SERVER_DIR" || ! write_state "$SERVER_DIR" "$installed_base"; then
        fail_update "${applied[@]}"
    fi
    ROLLBACK_ON_EXIT=delete
    retire_renamed_exes "$SERVER_DIR" "$stage"
}

# Every server release this installer accepts is incremental (see the metadata
# check above), so a server always installs as an overlay or a complete stage.
install_server() {
    printf '\nInstalling the Windows dedicated server...\n'
    local state_fp='' state_base='' state_upd='' same_base=0
    if state=$(read_state "$SERVER_DIR/.bannerlordcoop-install.json"); then
        state_fp=$(printf '%s' "$state" | sed -n '1p')
        state_base=$(printf '%s' "$state" | sed -n '2p')
        state_upd=$(printf '%s' "$state" | sed -n '3p')
        fingerprint_matches "$state_fp" && same_base=1
    fi

    if [ "$same_base" = 1 ] && [ "$state_upd" = "$UPD_SHA" ]; then
        printf 'The dedicated server is already up to date.\n'
        return 0
    fi

    get "$UPD_URL" "$WORK/server-update.7z" "$UPD_BYTES" "$UPD_SHA" "dedicated server update"
    unz "$WORK/server-update.7z" "$WORK/update-stage" "dedicated server update" \
        || die "Could not extract the update."

    if [ "$same_base" = 1 ]; then
        overlay_owned "$WORK/update-stage" "$state_base"
        printf 'Dedicated server updated without downloading the unchanged engine and assets.\n'
        return 0
    fi

    # A publish follows, so stop now rather than after the base download if it would have to stop.
    assert_no_stranded_install
    get "$BASE_URL" "$WORK/server-base.7z" "$BASE_BYTES" "$BASE_SHA" "dedicated server base"
    unz "$WORK/server-base.7z" "$WORK/complete-stage" "dedicated server base" \
        || die "Could not extract the base."
    unz "$WORK/server-update.7z" "$WORK/complete-stage" "dedicated server update" \
        || die "Could not overlay the update."
    assert_stage "$WORK/complete-stage" || die "The downloaded server release is incomplete."
    publish_server_stage "$WORK/complete-stage"
    printf 'Dedicated server installed with an incremental-update base.\n'
    [ -d "$SERVER_DIR.previous" ] && printf 'The previous install is kept at %s.previous\n' "$SERVER_DIR"
}

[ "$WANT_CLIENT" = 1 ] && install_client
[ "$WANT_SERVER" = 1 ] && install_server

printf '\n'
printf '  ____                              _               _    ____                  \n'
printf ' | __ )  __ _ _ __  _ __   ___ _ __| | ___  _ __ __| |  / ___|___   ___  _ __ \n'
printf " |  _ \\ / _\` | '_ \\| '_ \\ / _ \\ '__| |/ _ \\| '__/ _\` | | |   / _ \\ / _ \\| '_ \\\\\n"
printf ' | |_) | (_| | | | | | | |  __/ |  | | (_) | | | (_| | | |__| (_) | (_) | |_) |\n'
printf ' |____/ \\__,_|_| |_|_| |_|\\___|_|  |_|\\___/|_|  \\__,_|  \\____\\___/ \\___/| .__/\n'
printf '                                                                        |_|   \n'
printf '             |\\/\\/\\/|                                       |\\/\\/\\/|\n'
printf '             |######|                                       |######|\n'
printf '             |######|                                       |######|\n'
printf '             |######|                                       |######|\n'
printf '             |######|                                       |######|\n'
printf '              \\####/                                         \\####/\n'
printf '               \\##/                                           \\##/\n'
printf '                \\/                                             \\/\n'
printf '                ||                                             ||\n'
printf '                ||                                             ||\n'
printf '                ||                                             ||\n'
printf '\nInstallation complete!\n'
printf '\nInstallation locations:\n'
[ "$WANT_CLIENT" = 1 ] && printf '  Client: %s/Coop\n' "$MODULES_DIR"
[ "$WANT_SERVER" = 1 ] && printf '  Dedicated server: %s\n' "$SERVER_DIR"
printf '\nPress Enter to close the installer.\n'
[ "${BANNERLORDCOOP_INSTALLER_LAUNCHER:-}" = 1 ] || [ ! -t 0 ] || read -r _ || true
exit 0
