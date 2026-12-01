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

# Server TUI's file names, newest first. It shipped as BannerlordCoopServer.exe
# before its rename, so older releases and installs carry that name.
SERVER_LAUNCHERS=(ServerTUI.exe BannerlordCoopServer.exe)
LAUNCHER_MISSING='it has neither ServerTUI.exe nor BannerlordCoopServer.exe'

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

# Every exe of the server and its manager, old names too. An update replaces
# the manager's files, so an open manager counts as a running server.
SERVER_PROCESSES=("${SERVER_LAUNCHERS[@]}" ServerGUI.exe BannerlordCoopServerManager.exe)

# Whether path $1 exists, a dangling symlink included.
exists() { [ -e "$1" ] || [ -L "$1" ]; }

# Removes path $1 and fails when anything of it is left.
clear_path() {
    rm -rf "$1"
    ! exists "$1"
}

# Renames $1 to exactly $2, never into a folder already at $2.
move_exact() {
    exists "$2" && return 1
    mv -T "$1" "$2"
}

# Holds a lock beside folder $1 until the installer exits, so two installers
# never change the same folder: flock when there is one, else an atomic mkdir.
lock_target() {
    local lock status busy="Another installer is already changing $1. Let it finish, then run this one again."
    lock="$(dirname "$1")/.$(basename "$1").installer-lock"
    if command -v flock >/dev/null 2>&1; then
        exec 9>>"$lock" || die "Could not create the installer lock $lock."
        # util-linux flock exits 75 only for a held lock; BusyBox flock has no -E and exits 1 for one.
        case "$(flock --help 2>&1)" in
            *--conflict-exit-code*)
                flock -n -E 75 9
                status=$?
                [ "$status" = 75 ] && die "$busy" ;;
            *)
                flock -n 9
                status=$?
                [ "$status" = 1 ] && die "$busy" ;;
        esac
        [ "$status" = 0 ] || die "Could not create the installer lock $lock (flock exit $status)."
        return 0
    fi
    if ! mkdir "$lock.d" 2>/dev/null; then
        [ -d "$lock.d" ] || die "Could not create the installer lock $lock.d."
        die "$busy" "If no installer is running, remove $lock.d and try again."
    fi
    LOCK_DIR="$lock.d"
}
LOCK_DIR=''

# Top level folders where players can keep their own entries beside the shipped
# ones, so an update replaces only the shipped entries inside them.
SHARED_FOLDERS=(ClientModules)

# Removes the pre-rename exes from server folder $1 once stage $2 supplied the
# new ones, in Server TUI's LegacyExes order: the old manager goes only once the
# new manager is whole, and the old launcher only once no old manager is left.
retire_renamed_exes() {
    local root=$1 stage=$2
    [ -f "$stage/ServerTUI.exe" ] || return 0
    [ -f "$root/ServerTUI.exe" ] || return 0
    if [ -f "$root/BannerlordCoopServerManager.exe" ]; then
        [ -f "$stage/ServerGUI.exe" ] || return 0
        [ -f "$root/ServerGUI.exe" ] || return 0
        local installed staged
        installed=$(sha256sum < "$root/ServerGUI.exe") || return 0
        staged=$(sha256sum < "$stage/ServerGUI.exe") || return 0
        [ "$installed" = "$staged" ] || return 0
        if ! rm -f "$root/BannerlordCoopServerManager.exe"; then
            printf 'Could not remove the old BannerlordCoopServerManager.exe; Server TUI removes it when it starts.\n'
            return 0
        fi
    fi
    if [ -f "$root/BannerlordCoopServer.exe" ] && ! rm -f "$root/BannerlordCoopServer.exe"; then
        printf 'Could not remove the old BannerlordCoopServer.exe; Server TUI removes it when it starts.\n'
    fi
}

# Prints the exe a NUL separated command line on stdin runs, past the Wine,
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
        printf '%s' "$name"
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
            program=$(command_program < "$cmdline" 2>/dev/null) || continue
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

# Puts each server path in $@ back from the rollback copy, removing whatever
# the update left there first. Fails when any could not be restored.
restore_owned() {
    local relative failed=0
    for relative in "$@"; do
        if ! clear_path "$SERVER_DIR/$relative"; then
            failed=1
            continue
        fi
        exists "$WORK/rollback/$relative" || continue
        { mkdir -p "$SERVER_DIR/$(dirname "$relative")" && \
            cp -a "$WORK/rollback/$relative" "$SERVER_DIR/$relative"; } || failed=1
    done
    return "$failed"
}

# Rolls back the paths in $@ and stops. When any could not be restored, the
# work folder with the rollback copy stays and the message names it.
fail_update() {
    if restore_owned "$@"; then
        WORK_ON_EXIT=delete
        die "The server update failed and was rolled back."
    fi
    WORK_ON_EXIT=quiet
    die "The server update failed and could not be fully rolled back." \
        "Your previous server files are kept in $WORK/rollback. Copy them back into $SERVER_DIR before you start the server."
}

assert_stage() {
    local root=$1 required
    server_executable_name "$root" >/dev/null || { printf 'The server release is incomplete: %s.\n' "$LAUNCHER_MISSING" >&2; return 1; }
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

# Stops when a copy of an earlier server is left from an install that did not
# finish while the server folder holds no whole server, since the copy may hold
# the only saves. Neither folder is touched.
assert_no_stranded_install() {
    local copy
    server_install_complete "$SERVER_DIR" && return 0
    for copy in "$SERVER_DIR.previous" "$SERVER_DIR".replacing.*; do
        exists "$copy" || continue
        if ! exists "$SERVER_DIR"; then
            die "The server folder $SERVER_DIR is missing, but an earlier install left your previous server at $copy." \
                "Move it back to $SERVER_DIR, then run the installer again."
        fi
        die "The server folder $SERVER_DIR holds no complete server, and an earlier install left your previous server at $copy." \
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

# Stops before anything changes when the server folder, its server-data, the recovery copy or
# the copy's server-data is or holds a symlink at any depth. Any link stops the install, so no
# save sits behind a link the updater doesn't follow.
assert_no_linked_saves() {
    local links
    links=$(python3 - "$SERVER_DIR" "$SERVER_DIR/server-data" "$SERVER_DIR.previous" <<'PY'
import os, stat, sys
server, data, copy = sys.argv[1:4]
def unreadable(error):
    # A folder that can't be listed must stop the install, not be skipped.
    raise error
def entry(path):
    # The entry itself, never what a link points at, or None when there is nothing there.
    try:
        return os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return None
links = []
def report(root):
    found = entry(root)
    if found is None:
        return
    if stat.S_ISLNK(found.st_mode):
        links.append(root)
        return
    if not stat.S_ISDIR(found.st_mode):
        return
    for folder, dirs, files in os.walk(root, onerror=unreadable):
        for name in sorted(dirs + files):
            # lstat raises where islink would quietly say no, such as in a folder that can't be searched.
            if stat.S_ISLNK(os.lstat(os.path.join(folder, name)).st_mode):
                links.append(os.path.join(folder, name))
def is_link(path):
    found = entry(path)
    return found is not None and stat.S_ISLNK(found.st_mode)
# A server folder that is a link could lead to its own .previous, and the publish would clear its rollback.
if is_link(server):
    links.append(server)
else:
    report(data)
if is_link(copy):
    links.append(copy)
else:
    report(os.path.join(copy, "server-data"))
print(", ".join(links))
PY
) || die "Could not check $SERVER_DIR and $SERVER_DIR.previous for linked folders. The install stopped before replacing the server or clearing a rollback copy."
    [ -z "$links" ] || die "The updater won't change a server whose saves folder has linked folders or files, so your saves stay safe. Replace the link with the real folder, or update by hand." \
        "Linked: $links"
}

# Prints every entry of the recovery copy and its server-data with its type, size and change
# time, links never followed, so a change made while the installer works can be seen. Callers
# check its status, as it runs in a subshell where die can't stop the installer.
recovery_copy_state() {
    python3 - "$SERVER_DIR.previous" <<'PY'
import os, stat, sys
copy = sys.argv[1]
def unreadable(error):
    raise error
def show(path):
    info = os.lstat(path)
    print("%r %o %d %d" % (os.path.relpath(path, copy), info.st_mode, info.st_size, info.st_mtime_ns))
    return info
try:
    show(copy)
except FileNotFoundError:
    sys.exit(0)
data = os.path.join(copy, "server-data")
try:
    found = show(data)
except (FileNotFoundError, NotADirectoryError):
    sys.exit(0)
if stat.S_ISDIR(found.st_mode):
    for folder, dirs, files in os.walk(data, onerror=unreadable):
        for name in sorted(dirs + files):
            show(os.path.join(folder, name))
PY
}

# Copies every regular file in recovery copy $1's server-data that the server folder lacks or
# holds with other bytes into <server>/server-data/recovered-<time>/, so clearing the copy never
# loses a save. assert_no_linked_saves ran first, so neither tree has links. Any failure keeps it.
recover_server_data() {
    local copy=$1 recovered
    recovered=$(free_path "$SERVER_DIR/server-data/recovered-$(date +%Y%m%d-%H%M%S)")
    python3 - "$copy/server-data" "$SERVER_DIR/server-data" "$recovered" <<'PY' && return 0
import filecmp, os, shutil, stat, sys
source, active, recovered = sys.argv[1:4]
def unreadable(error):
    # A folder that can't be listed must stop the install, not be skipped.
    raise error
try:
    found = os.lstat(source)
except FileNotFoundError:
    sys.exit(0)
if not stat.S_ISDIR(found.st_mode):
    sys.exit("%s is not a folder" % source)
listed = []
for folder, dirs, files in os.walk(source, onerror=unreadable):
    for name in sorted(dirs + files):
        path = os.path.join(folder, name)
        mode = os.lstat(path).st_mode
        # The link check ran first; a link now means the folder changed since.
        if stat.S_ISLNK(mode):
            sys.exit("%s is a link" % path)
        # Only regular files hold stored bytes; a FIFO, socket or device does not.
        if stat.S_ISREG(mode):
            listed.append(path)
def already_kept(path, target):
    # The server folder holds the same bytes at the same place.
    try:
        return stat.S_ISREG(os.lstat(target).st_mode) and filecmp.cmp(path, target, shallow=False)
    except (FileNotFoundError, NotADirectoryError):
        return False
carried = 0
for path in listed:
    relative = os.path.relpath(path, source)
    if already_kept(path, os.path.join(active, relative)):
        continue
    destination = os.path.join(recovered, relative)
    os.makedirs(os.path.dirname(destination), exist_ok=True)
    shutil.copy2(path, destination)
    carried += 1
if carried:
    print("Kept %d file(s) from %s that are missing or different in the server folder, in %s. "
          "Your current saves are not changed." % (carried, source, recovered))
PY
    local partial=''
    exists "$recovered" && partial=" $recovered may already hold some of the files."
    die "Could not keep the saves in $copy, so it stays.$partial" \
        "Copy what you need from $copy/server-data, remove $copy, then run the installer again."
}

# Replaces the server folder with complete stage $1, keeping the player's saves,
# config and shared folder entries and the old folder as .previous.
publish_server_stage() {
    local stage=$1
    # Only a publish clears a recovery copy, so the check sits right before it; an overlay can repair a server.
    assert_no_stranded_install
    assert_no_linked_saves
    local copy_before copy_now
    copy_before=$(recovery_copy_state) || die "Could not read $SERVER_DIR.previous. The install stopped before replacing the server or clearing a rollback copy."
    # The publish replaces .previous, so its saves the server lacks move into the server first, and so into the stage.
    # The check above already stopped if the server folder is missing beside a .previous.
    if exists "$SERVER_DIR.previous"; then
        recover_server_data "$SERVER_DIR.previous"
    fi
    if [ -d "$SERVER_DIR/server-data" ]; then
        mkdir -p "$stage/server-data"
        cp -a "$SERVER_DIR/server-data/." "$stage/server-data/" \
            || die "Could not preserve server-data (your saves and config)."
    fi
    carry_shared_entries "$stage"
    write_state "$stage" "$BASE_SHA" || die "The install marker could not be written."
    assert_server_stopped
    # Immediately before .previous is cleared: a link, or any change since its saves were kept, stops the install.
    assert_no_linked_saves
    copy_now=$(recovery_copy_state) || die "Could not read $SERVER_DIR.previous. The install stopped before replacing the server or clearing a rollback copy."
    [ "$copy_now" = "$copy_before" ] || die "$SERVER_DIR.previous changed while the installer worked. The install stopped before replacing the server or clearing a rollback copy." \
        "Run the installer again."
    clear_path "$SERVER_DIR.previous" \
        || die "Could not clear the old rollback copy at $SERVER_DIR.previous. Close anything using it and run the installer again."
    publish_dir "$stage" "$SERVER_DIR" keep
}

select_server_path() {
    local recommended answer path items
    recommended="$HOME/Downloads/BannerlordCoop Dedicated Server"
    printf '\nThe dedicated server does not belong inside the Bannerlord game installation.\n'
    items=$(command ls -A "$recommended" 2>/dev/null || true)
    if [ -z "$items" ] || server_executable_name "$recommended" >/dev/null; then
        if ask "Install it in the recommended folder?
  $recommended"; then
            SERVER_DIR=$recommended
            return 0
        fi
    else
        printf 'The recommended folder already contains unrelated files, so it will not be used.\n'
    fi
    while :; do
        printf 'Enter an empty folder or an existing BannerlordCoop dedicated-server folder (or Q to cancel): '
        read -r answer || die "Installation cancelled."
        case "$answer" in
            [Qq]|[Qq][Uu][Ii][Tt]) die "Installation cancelled." ;;
        esac
        path=${answer%"/"}
        if [ -f "$path" ]; then
            printf 'The selected path is a file, not a folder.\n'
            continue
        fi
        items=$(command ls -A "$path" 2>/dev/null || true)
        if [ -n "$items" ] && ! server_executable_name "$path" >/dev/null; then
            printf 'That folder is not empty and is not an existing BannerlordCoop server installation.\n'
            printf 'Choose an empty folder so unrelated files cannot be overwritten.\n'
            continue
        fi
        if ask "Install the dedicated server into ${path}?"; then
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

# The work folder at exit: delete it; warn, keeping it while an update changes the
# server so a stop part way keeps the rollback copy; quiet, kept and already named.
WORK=''
WORK_ON_EXIT=delete
# The old install while publish_dir has it moved aside.
MOVED_ASIDE=''
on_exit() {
    rm -rf "$AUTH_WORK"
    if [ "$WORK_ON_EXIT" = warn ]; then
        printf '\nThe server update stopped part way. Your previous server files are kept in %s/rollback. Copy them back into %s before you start the server.\n' "$WORK" "$SERVER_DIR" >&2
    elif [ "$WORK_ON_EXIT" = delete ] && [ -n "$WORK" ]; then
        rm -rf "$WORK"
    fi
    if [ -n "$MOVED_ASIDE" ] && exists "$MOVED_ASIDE"; then
        printf '\nThe install stopped part way. Your previous install is kept at %s.\n' "$MOVED_ASIDE" >&2
    fi
    [ -z "$LOCK_DIR" ] || rmdir "$LOCK_DIR" 2>/dev/null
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

publish_dir() {
    local src=$1 dst=$2 keep=${3:-}
    mkdir -p "$(dirname "$dst")" || die "Could not create $(dirname "$dst")."
    local old=""
    if [ -d "$dst" ]; then
        # A name no copy has, so no earlier copy is ever removed here.
        old=$(free_path "$dst.replacing.$$")
        # The caller cleared .previous right after checking it; one that is back now was never checked, so it stays.
        if [ "$keep" = keep ] && exists "$dst.previous"; then
            die "$dst.previous appeared while the installer worked, so it stays and the server was not replaced." \
                "Run the installer again."
        fi
        # Set first, so a stop during the move still names it; a move that fails leaves nothing there to name.
        MOVED_ASIDE=$old
        move_exact "$dst" "$old" || die "Could not move the old install aside." "$dst"
    fi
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
    if [ -n "$old" ]; then
        if [ "$keep" = keep ]; then
            move_exact "$old" "$dst.previous" || printf 'The previous installation is kept at %s\n' "$old"
        else
            rm -rf "$old"
        fi
        MOVED_ASIDE=''
    fi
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

# Sets UPDATE_OWNED to the server paths update stage $1 replaces, as
# Get-ServerUpdateOwnedPaths does on Windows.
server_update_owned_paths() {
    local stage=$1 launcher
    launcher=$(server_executable_name "$stage") || die "The server update is incomplete: $LAUNCHER_MISSING."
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
    local entry shared child
    for entry in "$stage"/* "$stage"/.[!.]*; do
        exists "$entry" || continue
        relative=${entry##*/}
        case "$relative" in
            engine|server-data|.bannerlordcoop*|"$launcher"|release-info.txt) continue ;;
        esac
        for shared in "${SHARED_FOLDERS[@]}"; do
            if [ "$relative" = "$shared" ] && [ -d "$entry" ]; then
                for child in "$entry"/* "$entry"/.[!.]*; do
                    exists "$child" && UPDATE_OWNED+=("$relative/${child##*/}")
                done
                continue 2
            fi
        done
        UPDATE_OWNED+=("$relative")
    done
    # A release from before the rename leaves the newer build's exes stale, and
    # ServerTUI.exe would win over the launcher it ships, so they go with it.
    if [ "$launcher" != ServerTUI.exe ]; then
        for relative in ServerTUI.exe ServerGUI.exe; do
            exists "$stage/$relative" && continue
            exists "$SERVER_DIR/$relative" && UPDATE_OWNED+=("$relative")
        done
    fi
}
UPDATE_OWNED=()

# Replaces the paths update stage $1 owns in the server folder, backed up first
# and rolled back on any failure, then writes the marker for base $2.
overlay_owned() {
    local stage=$1 installed_base=$2 relative
    server_update_owned_paths "$stage"
    local owned=("${UPDATE_OWNED[@]}")
    mkdir -p "$WORK/rollback" || die "Could not create a rollback copy."
    for relative in "${owned[@]}"; do
        exists "$SERVER_DIR/$relative" || continue
        mkdir -p "$WORK/rollback/$(dirname "$relative")"
        cp -a "$SERVER_DIR/$relative" "$WORK/rollback/$relative" \
            || die "Could not back up $relative before updating."
    done
    assert_server_stopped
    # From the first change until the commit or a whole rollback, the rollback copy stays.
    WORK_ON_EXIT=warn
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
    WORK_ON_EXIT=delete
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
    [ -d "$SERVER_DIR.previous" ] && printf 'The previous installation is retained for rollback at %s.previous\n' "$SERVER_DIR"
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
