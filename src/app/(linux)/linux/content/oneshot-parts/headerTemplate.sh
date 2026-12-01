cat > "$HOME/coop-setup.sh" <<'COOP_SETUP_EOF'
#!/usr/bin/env bash
# ==============================
@@TITLE@@
# Read it first, then run it. Safe to re-run: finished steps are skipped (or pass --resume).
#
# It will:
@@STEP1@@
#   2. Download the latest Co-op client + Windows dedicated server from the
#      official GitHub release and verify their SHA-256 checksums (~2.65 GB).
#   3. Unpack them under ~/Games/BannerlordCoop and write start-server.sh.
@@STEP4@@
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
