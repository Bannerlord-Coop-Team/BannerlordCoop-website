# ---- 1. checks --------------------------------------------------------------
if [ "$(id -u)" -eq 0 ] && [ "${COOP_ALLOW_ROOT:-0}" != 1 ]; then
  die "Run this as your normal user (it uses sudo only where needed). Steam and Proton must not run as root."
fi
[ -r /etc/os-release ] && . /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in *" steamos "*|*" arch "*) ;; *)
  note "This script is written for SteamOS but this looks like: ${PRETTY_NAME:-unknown}."
  confirm "Run it anyway?" || die "Cancelled. Nothing was changed."
  ;; esac
note "No system changes: SteamOS stays read-only. Tools go in ~/.local/bin. Steam Deck is not officially supported by Co-op - run this in Desktop Mode."
