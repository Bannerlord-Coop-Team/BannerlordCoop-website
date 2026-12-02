# ---- 1. checks --------------------------------------------------------------
if [ "$(id -u)" -eq 0 ] && [ "${COOP_ALLOW_ROOT:-0}" != 1 ]; then
  die "Run this as your normal user (it uses sudo only where needed). Steam and Proton must not run as root."
fi
[ -r /etc/os-release ] && . /etc/os-release
if [ "${ID:-}" = bazzite ] || [ -f /run/ostree-booted ]; then
  die "This system is immutable (${PRETTY_NAME:-ostree}). Do not run dnf or rpm-ostree. Choose Bazzite in the guide: it installs 7-Zip for your user and leaves the image alone."
fi
case " ${ID:-} ${ID_LIKE:-} " in *" fedora "*|*" nobara "*) ;; *)
  note "This script is written for Fedora but this looks like: ${PRETTY_NAME:-unknown}."
  confirm "Run it anyway?" || die "Cancelled. Nothing was changed."
  ;; esac
note "Uses sudo only for packages that are not already installed."
