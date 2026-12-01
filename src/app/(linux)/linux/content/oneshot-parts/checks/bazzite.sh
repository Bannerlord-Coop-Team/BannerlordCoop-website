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
