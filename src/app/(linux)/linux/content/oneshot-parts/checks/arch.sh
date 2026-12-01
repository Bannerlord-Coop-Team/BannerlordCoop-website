# ---- 1. checks --------------------------------------------------------------
if [ "$(id -u)" -eq 0 ] && [ "${COOP_ALLOW_ROOT:-0}" != 1 ]; then
  die "Run this as your normal user (it uses sudo only where needed). Steam and Proton must not run as root."
fi
[ -r /etc/os-release ] && . /etc/os-release
if [ "${ID:-}" = steamos ] || [ -x /usr/bin/steamos-readonly ]; then
  die "SteamOS is read-only. Do not run pacman. Choose Steam Deck in the guide: it installs 7-Zip for your user and leaves SteamOS alone."
fi
case " ${ID:-} ${ID_LIKE:-} " in *" arch "*|*" manjaro "*|*" endeavouros "*|*" cachyos "*) ;; *)
  note "This script is written for Arch Linux but this looks like: ${PRETTY_NAME:-unknown}."
  confirm "Run it anyway?" || die "Cancelled. Nothing was changed."
  ;; esac
note "Uses sudo only for packages that are not already installed."
