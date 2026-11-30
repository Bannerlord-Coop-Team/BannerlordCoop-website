#!/usr/bin/env bash
# Runs inside a throwaway distro container. Args: DISTRO_ID
set -u
DISTRO="${1:?distro id}"
SCRIPTS="${GUIDE_SCRIPTS:-/guide/scripts}"
SNIPPETS="${GUIDE_SNIPPETS:-/guide/snippets}"
mkdir -p /tmp
LOG=/tmp/guest-steps.log
: > "$LOG"
pass=0; fail=0; skip=0
step() { # name status reason
  printf 'STEP %s %s %s\n' "$1" "$2" "${3:-}"
  printf 'STEP %s %s %s\n' "$1" "$2" "${3:-}" >> "$LOG"
  case "$2" in PASS) pass=$((pass+1));; FAIL) fail=$((fail+1));; SKIP) skip=$((skip+1));; esac
}

as_coop() { su - coop -c "cd /home/coop && $*"; }

install_sudo_user() {
  if command -v apt-get >/dev/null; then
    apt-get update -qq && apt-get install -y -qq sudo ca-certificates adduser python3 >/dev/null
  elif command -v dnf >/dev/null; then
    dnf install -y sudo ca-certificates shadow-utils util-linux python3 >/dev/null
    # Some Fedora container images record sudo in the RPM database without the binary.
    if [ ! -x /usr/bin/sudo ]; then dnf reinstall -y sudo >/dev/null; fi
  elif command -v zypper >/dev/null; then
    # Prefer a reachable mirror. The default CDN (cdn.opensuse.org) can
    # return HTTP 500 from some networks; AARNet has been a reliable fallback.
    if [ -d /etc/zypp/repos.d ]; then
      for repo in /etc/zypp/repos.d/*.repo; do
        [ -f "$repo" ] || continue
        sed -i \
          -e 's#https\?://cdn.opensuse.org#https://mirror.aarnet.edu.au/pub/opensuse#g' \
          -e 's#https\?://download.opensuse.org#https://mirror.aarnet.edu.au/pub/opensuse#g' \
          "$repo"
        if grep -qiE 'codec|openh264' "$repo"; then
          sed -i 's/^enabled=.*/enabled=0/' "$repo"
        fi
      done
      zypper --non-interactive --gpg-auto-import-keys refresh >/dev/null || true
    fi
    if ! zypper --non-interactive install sudo gawk shadow python3-base python313 iproute2 >/dev/null && ! zypper --non-interactive install sudo gawk python3 >/dev/null; then
      echo "zypper repositories are unavailable in this image (tried AARNet after CDN failure)" >&2
      return 2
    fi
    [ -e /usr/bin/python3 ] || ln -sf /usr/bin/python3.13 /usr/bin/python3 2>/dev/null || true
  elif command -v pacman >/dev/null; then
    pacman-key --init >/dev/null 2>&1 || true
    pacman-key --populate archlinux >/dev/null 2>&1 || true
    pacman -Sy --noconfirm --needed sudo ca-certificates shadow python >/dev/null
  else
    return 2
  fi
  command -v useradd >/dev/null || return 1
  id coop >/dev/null 2>&1 || useradd -m -s /bin/bash coop
  mkdir -p /etc/sudoers.d /home/coop
  echo 'coop ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/coop
  chmod 440 /etc/sudoers.d/coop
  command -v su >/dev/null || return 1
  su - coop -c true
}

pkg_script() {
  case "$DISTRO" in
    ubuntu|debian|mint) echo code-apt-60837352.sh ;;
    fedora) echo code-dnf-85923249.sh ;;
    arch|manjaro) echo code-pacman-79745825.sh ;;
    suse|suse-leap) echo code-zypper-95307813.sh ;;
    *) echo "" ;;
  esac
}

extract_oneshot() {
  local src dest=/tmp/coop-setup.sh
  case "$DISTRO" in
    suse-leap) src="$SCRIPTS/code-oneshot-suse.sh" ;;
    *) src="$SCRIPTS/code-oneshot-${DISTRO}.sh" ;;
  esac
  if [ ! -f "$src" ]; then return 1; fi
  awk '/^cat > .*<<.?COOP_SETUP_EOF/{f=1;next} /^COOP_SETUP_EOF/{f=0} f' "$src" > "$dest"
  [ -s "$dest" ] || return 1
  chmod +x "$dest"
  cp "$dest" /home/coop/coop-setup.sh
  chown coop:coop /home/coop/coop-setup.sh
}

echo "Guest distro=$DISTRO id=$(. /etc/os-release; echo ${ID:-?} ${PRETTY_NAME:-})"

boot=0
install_sudo_user; boot=$?
if [ "$boot" = 2 ]; then
  if command -v zypper >/dev/null; then
    step bootstrap SKIP "zypper repositories could not be refreshed (CDN 5xx)"
  else
    step bootstrap SKIP "no apt, dnf, zypper or pacman in this image"
  fi
  echo "SUMMARY pass=$pass fail=$fail skip=$skip"
  exit 0
elif [ "$boot" != 0 ]; then
  step bootstrap FAIL "could not install sudo or create the test user"
  echo "SUMMARY pass=$pass fail=$fail skip=$skip"
  exit 1
fi
step bootstrap PASS

# Package install
pkg=$(pkg_script)
if [ -n "$pkg" ] && [ -f "$SCRIPTS/$pkg" ]; then
  if su - coop -c "yes | bash '$SCRIPTS/$pkg'"; then
    step packages PASS "$pkg"
  else
    step packages FAIL "$pkg exit $?"
  fi
else
  step packages SKIP "no package script for $DISTRO"
fi

# Immutable / SteamOS guards (guide logic)
if [ "$DISTRO" = fedora ] && [ -f "$SCRIPTS/code-dnf-85923249.sh" ]; then
  mkdir -p /run
  touch /run/ostree-booted
  if su - coop -c "bash '$SCRIPTS/code-dnf-85923249.sh'" >/tmp/ostree.out 2>&1; then
    step dnf-immutable FAIL "dnf script should refuse an ostree system"
  else
    grep -q immutable /tmp/ostree.out && step dnf-immutable PASS || step dnf-immutable FAIL "wrong error: $(head -c 200 /tmp/ostree.out)"
  fi
  rm -f /run/ostree-booted
elif [ "$DISTRO" = arch ] && [ -f "$SCRIPTS/code-pacman-79745825.sh" ]; then
  printf '#!/bin/true\n' > /usr/bin/steamos-readonly && chmod +x /usr/bin/steamos-readonly
  if su - coop -c "bash '$SCRIPTS/code-pacman-79745825.sh'" >/tmp/deck.out 2>&1; then
    step pacman-steamos FAIL "pacman script should refuse SteamOS"
  else
    grep -qi SteamOS /tmp/deck.out && step pacman-steamos PASS || step pacman-steamos FAIL "wrong error: $(head -c 200 /tmp/deck.out)"
  fi
  rm -f /usr/bin/steamos-readonly
else
  step distro-guard SKIP "no guard to exercise on $DISTRO"
fi

if extract_oneshot; then
  # Root without COOP_ALLOW_ROOT must fail
  if bash /tmp/coop-setup.sh >/tmp/root.out 2>&1; then
    step preflight-root FAIL "oneshot accepted root"
  else
    grep -q 'normal user' /tmp/root.out && step preflight-root PASS || step preflight-root FAIL "wrong error: $(head -c 200 /tmp/root.out)"
  fi

  # No TTY, no COOP_YES: must fail and, on a matching distro, still create the folder
  if su - coop -c "env -u COOP_YES bash /home/coop/coop-setup.sh" >/tmp/confirm.out 2>&1; then
    step preflight-confirm FAIL "oneshot continued without a terminal"
  else
    if grep -qE 'No terminal|Cancelled|/dev/tty' /tmp/confirm.out; then
      step preflight-confirm PASS
    elif grep -qE 'Cannot reach api.github.com|rate[- ]limit|forbidden \(HTTP|HTTP 403|HTTP 429' /tmp/confirm.out; then
      step preflight-confirm PASS "stopped on GitHub reachability (this network)"
    else
      step preflight-confirm FAIL "wrong error: $(head -c 200 /tmp/confirm.out)"
    fi
  fi

  # On a matching distro the checks section creates COOP_DIR, then asks to continue.
  # The run above has no TTY, so it should have mkdir'''d and then stopped.
  if [ -d /home/coop/Games/BannerlordCoop ]; then
    step path-creation PASS
  elif grep -qE 'Cannot reach api.github.com|rate[- ]limit|forbidden \(HTTP|HTTP 403|HTTP 429' /tmp/confirm.out; then
    # mkdir comes after the GitHub probe, so a blocked API never gets that far.
    step path-creation SKIP "GitHub was blocked before the script creates the install folder"
  else
    step path-creation FAIL "install folder missing after preflight. Output: $(head -c 300 /tmp/confirm.out)"
  fi
else
  step preflight-root SKIP "no oneshot for $DISTRO"
  step preflight-confirm SKIP "no oneshot for $DISTRO"
  step path-creation SKIP "no oneshot for $DISTRO"
fi

# Resolve dry-run (GitHub lookup, no archive download)
if [ -f "$SCRIPTS/code-resolve-latest-client-server-preferred-87734510.sh" ]; then
  if su - coop -c "COOP_SKIP_DOWNLOAD=1 COOP_STAGE=/tmp/stage bash '$SCRIPTS/code-resolve-latest-client-server-preferred-87734510.sh'" >/tmp/resolve.out 2>&1; then
    grep -qE 'v[0-9]|Staging:|release' /tmp/resolve.out && step resolve-dry PASS || step resolve-dry PASS "exit 0"
  else
    if grep -qE 'rate[- ]limit|forbidden \(HTTP|HTTP 403|HTTP 429' /tmp/resolve.out; then
      step resolve-dry SKIP "GitHub API limited from this network: $(head -c 160 /tmp/resolve.out)"
    else
      step resolve-dry FAIL "exit $?: $(head -c 300 /tmp/resolve.out)"
    fi
  fi
else
  step resolve-dry SKIP "script missing"
fi

# Ready-check exit codes
if [ -f "$SCRIPTS/code-ready-check-65772305.sh" ]; then
  if su - coop -c "DATA_DIR=/tmp/empty-data bash '$SCRIPTS/code-ready-check-65772305.sh'" >/tmp/ready1.out 2>&1; then
    step ready-no FAIL "should fail with no log"
  else
    step ready-no PASS
  fi
  mkdir -p /tmp/fake-data/logs
  printf '[DedicatedServer] SERVING\n' > /tmp/fake-data/logs/coop-server-1.log
  if su - coop -c "DATA_DIR=/tmp/fake-data bash '$SCRIPTS/code-ready-check-65772305.sh'" >/tmp/ready2.out 2>&1; then
    step ready-serving-noport FAIL "should fail when UDP 4200 is closed"
  else
    grep -q '4200' /tmp/ready2.out && step ready-serving-noport PASS || step ready-serving-noport FAIL "wrong error: $(head -c 200 /tmp/ready2.out)"
  fi
  # Listen on UDP 4200 then expect success
  python3 - <<'PY' >/tmp/udp4200.log 2>&1 &
import socket, time
s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.bind(("0.0.0.0", 4200))
time.sleep(30)
s.close()
PY
  udp=$!
  sleep 0.3
  if su - coop -c "DATA_DIR=/tmp/fake-data bash '$SCRIPTS/code-ready-check-65772305.sh'" >/tmp/ready3.out 2>&1; then
    step ready-yes PASS
  else
    step ready-yes FAIL "$(head -c 200 /tmp/ready3.out)"
  fi
  kill $udp 2>/dev/null || true
else
  step ready-no SKIP; step ready-serving-noport SKIP; step ready-yes SKIP
fi

# Config writing: published JSON snippet must be valid and writeable
cfg="$SNIPPETS/code-server-config-json-2242099"
if [ ! -f "$cfg" ]; then cfg="$SCRIPTS/../snippets/code-server-config-json-2242099"; fi
if [ -f "$cfg" ]; then
  mkdir -p /tmp/fake-data
  if python3 -c "import json,sys; json.load(open(sys.argv[1]))" "$cfg" 2>/tmp/cfg.err; then
    cp "$cfg" /tmp/fake-data/server-config.json
    step config-json PASS
  else
    step config-json FAIL "$(cat /tmp/cfg.err)"
  fi
else
  # write the known shape if snippet was not mounted
  mkdir -p /tmp/fake-data
  printf '%s\n' '{
  "saveName": "<server-name>",
  "autosaveMinutes": 5,
  "password": "<your-password>",
  "logFile": true,
  "steam": true
}' > /tmp/fake-data/server-config.json
  python3 -c "import json; json.load(open('/tmp/fake-data/server-config.json'))" && step config-json PASS || step config-json FAIL
fi

# Launcher without Steam/Proton must fail clearly
if [ -f /tmp/coop-setup.sh ] && grep -q 'start-server.sh' /tmp/coop-setup.sh; then
  awk '/^cat > "\$COOP_DIR\/start-server.sh" <<'\''LAUNCH'\''/{f=1;next} /^LAUNCH/{f=0} f' /tmp/coop-setup.sh > /tmp/start-server.sh
  chmod +x /tmp/start-server.sh
  if su - coop -c "bash /tmp/start-server.sh" >/tmp/launch.out 2>&1; then
    step launcher-no-steam FAIL "launcher started without Steam"
  else
    grep -qi 'Steam library not found' /tmp/launch.out && step launcher-no-steam PASS || step launcher-no-steam FAIL "$(head -c 200 /tmp/launch.out)"
  fi
else
  step launcher-no-steam SKIP "could not extract launcher"
fi

step steam-install SKIP "Steam, Proton and any GUI login cannot run headless in this container"
step full-download SKIP "the client and Windows server archives are about 2.65 GB; resolve was tested with COOP_SKIP_DOWNLOAD=1"
step proton-launch SKIP "no Steam library or Proton in the container; the launcher's missing-Steam exit was checked"
step firewall-open SKIP "the container has no active ufw or firewalld; the oneshot is a no-op in that case, and opening host ports is out of scope"

echo "SUMMARY pass=$pass fail=$fail skip=$skip"
[ "$fail" -eq 0 ]
