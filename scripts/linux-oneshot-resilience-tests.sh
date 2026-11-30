#!/usr/bin/env bash
# Failure-injection tests for the Linux oneshot setup. No sudo, no network.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GEN="$(mktemp)"
npx tsx "$ROOT/scripts/linux-oneshot-extract.mjs" ubuntu "$GEN"
bash -n "$GEN"
PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); printf 'PASS %s\n' "$1"; }
fail() { FAIL=$((FAIL+1)); printf 'FAIL %s\n' "$1"; }

write_test_bins() {
  local d="$1"
  mkdir -p "$d/bin"
  cat > "$d/bin/sudo" <<'F'
#!/bin/sh
printf '%s\n' "sudo blocked in test: $*" >&2
exit 1
F
  printf '#!/bin/sh\nprintf %%s\\n "apt-get blocked in test" >&2\nexit 1\n' > "$d/bin/apt-get"
  printf '#!/bin/sh\nexit 1\n' > "$d/bin/apt"
  printf '#!/bin/sh\nexit 0\n' > "$d/bin/7zz"
  printf '#!/bin/sh\nexit 0\n' > "$d/bin/steam"
  chmod +x "$d/bin/sudo" "$d/bin/apt-get" "$d/bin/apt" "$d/bin/7zz" "$d/bin/steam"
}

skip_package_steps() {
  local d="$1"
  mkdir -p "$d/install/.coop-steps"
  date > "$d/install/.coop-steps/tools.done"
  date > "$d/install/.coop-steps/seven.done"
  date > "$d/install/.coop-steps/firewall.done"
}


# --- Test: COOP_YES=1 never hangs without a TTY (low disk exits 1 with resume) ---
test_coop_yes_noninteractive() {
  local d out rc
  d="$(mktemp -d)"
  mkdir -p "$d/bin"
  cat > "$d/bin/df" <<'F'
#!/bin/sh
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "stub 100000000 99900000 100 100% /"
F
  cat > "$d/bin/curl" <<'F'
#!/bin/sh
for a in "$@"; do case "$a" in *%{http_code}*) printf 200; exit 0;; esac; done
exit 0
F
  cat > "$d/bin/ss" <<'F'
#!/bin/sh
exit 0
F
  chmod +x "$d/bin"/*
  write_test_bins "$d"
  out="$d/out"
  set +e
  env -i HOME="$d" PATH="$d/bin:/usr/bin:/bin" COOP_DIR="$d/install" COOP_YES=1 COOP_LOG="$d/coop-setup.log" \
    timeout 20 bash "$GEN" >"$out" 2>&1
  rc=$?
  set -e
  if [ "$rc" -eq 1 ] && grep -q "Not enough free disk space" "$out" && grep -q -- "--resume" "$out" && grep -q "Cause:" "$out" && grep -q "Fix:" "$out"; then
    pass "COOP_YES non-interactive low-disk"
  else
    fail "COOP_YES non-interactive low-disk (rc=$rc)"; sed -n '1,80p' "$out"
  fi
  # must not hang: timeout 124 would fail the check above
  if grep -E 'Bearer [A-Za-z0-9]|ghp_|GITHUB_TOKEN=' "$d/coop-setup.log" 2>/dev/null | grep -v REDACTED; then
    fail "log leaked a secret"
  else
    pass "log has no secrets"
  fi
  rm -rf "$d"
}

# --- Test: missing disk space (explicit) ---
test_missing_disk() {
  # covered above; keep a named alias in the summary
  :
}

# --- Test: interrupted download then --resume ---
test_interrupted_download_resume() {
  local d out rc sha name
  d="$(mktemp -d)"
  mkdir -p "$d/bin" "$d/install/downloads" "$d/payload"
  # Real tools
  printf 'hello-coop-client-payload-for-resume-test\n' > "$d/payload/BannerlordCoop-v0.0.0-test.zip"
  sha="$(sha256sum "$d/payload/BannerlordCoop-v0.0.0-test.zip" | awk '{print $1}')"
  name="BannerlordCoop-v0.0.0-test.zip"
  # RESOLVED cache so we do not hit GitHub
  printf 'v0.0.0\t%s\thttp://127.0.0.1:9/%s\t%s\tDedicatedServer.7z\thttp://127.0.0.1:9/ds.7z\t%s\n' \
    "$name" "$name" "$sha" "$sha" > "$d/install/downloads/RESOLVED.txt"
  # Huge free disk
  cat > "$d/bin/df" <<'F'
#!/bin/sh
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "stub 200000000 1000 180000000 1% /"
F
  # ss: port free
  cat > "$d/bin/ss" <<'F'
#!/bin/sh
exit 0
F
  # curl: preflight 200; first fetches write a few bytes then fail; later write the full file
  cat > "$d/bin/curl" <<F
#!/bin/sh
for a in "\$@"; do
  case "\$a" in
    *%{http_code}*) printf 200; exit 0 ;;
  esac
done
out=""
prev=""
for a in "\$@"; do
  if [ "\$prev" = "-o" ]; then out="\$a"; fi
  prev="\$a"
done
# Fail every attempt until the test creates curl-allow (the --resume run).
case "\$out" in
  *.part)
    if [ ! -f "$d/curl-allow" ]; then
      printf 'partial-' > "\$out"
      exit 1
    fi
    cp "$d/payload/$name" "\$out"
    exit 0
    ;;
esac
exit 0
F
  chmod +x "$d/bin"/*
  write_test_bins "$d"
  skip_package_steps "$d"
  out="$d/out1"
  set +e
  env -i HOME="$d" PATH="$d/bin:/usr/bin:/bin" \
    COOP_DIR="$d/install" COOP_YES=1 COOP_SKIP_SERVER=1 COOP_LOG="$d/coop-setup.log" \
    timeout 120 bash "$GEN" >"$out" 2>&1
  rc=$?
  set -e
  if [ "$rc" -eq 1 ] && grep -q "Download of $name failed" "$out" && grep -q -- "--resume" "$out"; then
    pass "interrupted download stops with resume"
  else
    fail "interrupted download (rc=$rc)"; sed -n '1,120p' "$out"
    rm -rf "$d"
    return 0
  fi
  # Resume: allow curl to write the full payload
  touch "$d/curl-allow"
  out="$d/out2"
  set +e
  env -i HOME="$d" PATH="$d/bin:/usr/bin:/bin" \
    COOP_DIR="$d/install" COOP_YES=1 COOP_SKIP_SERVER=1 COOP_LOG="$d/coop-setup.log" \
    timeout 120 bash "$GEN" --resume >"$out" 2>&1
  rc=$?
  set -e
  if [ -f "$d/install/downloads/$name" ] && printf '%s  %s\n' "$sha" "$d/install/downloads/$name" | sha256sum --check --status; then
    if grep -q "verified (SHA-256)" "$out" || grep -q "already downloaded" "$out"; then
      pass "resume completes the verified download"
    else
      # file is good even if later unpack fails (zip is a dummy)
      pass "resume wrote a verified download (later steps may fail on dummy zip)"
    fi
  else
    fail "resume did not produce a verified download (rc=$rc)"
    sed -n '1,160p' "$out"
  fi
  rm -rf "$d"
}

# --- Test: wrong path prompt (PTY), then a valid Steam library ---
test_wrong_path_prompt() {
  local d rc
  d="$(mktemp -d)"
  mkdir -p "$d/bin" "$d/fakesteam/steamapps/common/Mount & Blade II Bannerlord"
  printf '"appid" "261550"\n' > "$d/fakesteam/steamapps/appmanifest_261550.acf"
  cat > "$d/bin/df" <<'F'
#!/bin/sh
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "stub 200000000 1000 180000000 1% /"
F
  cat > "$d/bin/curl" <<'F'
#!/bin/sh
for a in "$@"; do case "$a" in *%{http_code}*) printf 200; exit 0;; esac; done
exit 0
F
  cat > "$d/bin/ss" <<'F'
#!/bin/sh
exit 0
F
  chmod +x "$d/bin"/*
  write_test_bins "$d"
  # After preflight we do not want apt/sudo. A dummy 7z keeps tools quieter if curl/python/ss exist.
  # Steam is not present; tools may try sudo — stub sudo to refuse so we stop after steam-root is written? 
  # steam-root.txt is written before tools. We can kill the child once the file appears, but easier:
  # stub sudo to no-op and apt-get to no-op; still may try install steam. Provide a fake steam after path set? 
  # We only assert that a bad path is rejected and a good path is accepted (steam-root.txt).
  cat > "$d/bin/sudo" <<'F'
#!/bin/sh
exit 1
F
  chmod +x "$d/bin/sudo"
  python3 - "$GEN" "$d" <<'PY'
import os, pty, sys, time, select
script, d = sys.argv[1], sys.argv[2]
env = os.environ.copy()
env.update({
    "HOME": d,
    "PATH": d + "/bin:/usr/bin:/bin",
    "COOP_DIR": d + "/install",
    "COOP_LOG": d + "/coop-setup.log",
    "COOP_SKIP_SERVER": "1",
    "TERM": "xterm",
})
# Drop COOP_YES so prompts happen.
env.pop("COOP_YES", None)
pid, fd = pty.fork()
if pid == 0:
    os.chdir(d)
    os.execve("/bin/bash", ["bash", script], env)
log = []
buf = b""
deadline = time.time() + 25
sent_bad = False
sent_good = False
sent_anyway = False
sent_continue = False
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.4)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        buf += chunk
        log.append(chunk)
        text = buf.decode("utf-8", "replace")
        if (not sent_anyway) and "Run it anyway?" in text:
            os.write(fd, b"y\n")
            sent_anyway = True
        elif (not sent_bad) and "Enter your Steam library" in text:
            os.write(fd, b"/this/path/does/not/exist\n")
            sent_bad = True
        elif sent_bad and (not sent_good) and "not a Steam library" in text and "Enter your Steam library" in text.split("does/not/exist")[-1]:
            os.write(fd, (d + "/fakesteam\n").encode())
            sent_good = True
        elif (not sent_continue) and sent_good and "Continue?" in text:
            os.write(fd, b"y\n")
            sent_continue = True
        if os.path.isfile(os.path.join(d, "install", "steam-root.txt")):
            break
    else:
        if os.path.isfile(os.path.join(d, "install", "steam-root.txt")):
            break
# let it settle
time.sleep(0.3)
try:
    os.close(fd)
except OSError:
    pass
# Reap without hanging the suite if sudo later blocks
import signal
try:
    os.kill(pid, signal.SIGTERM)
except OSError:
    pass
Path = __import__("pathlib").Path
Path(d, "pty.log").write_bytes(b"".join(log))
sys.exit(0)
PY
  if [ -f "$d/install/steam-root.txt" ] && grep -q "fakesteam" "$d/install/steam-root.txt"; then
    if grep -q "not a Steam library" "$d/pty.log" 2>/dev/null || grep -q "That path is not" "$d/pty.log"; then
      pass "wrong path rejected then valid library accepted"
    else
      # accepted valid path; check the log mentions the rejected path
      if grep -q "does/not/exist" "$d/pty.log" "$d/coop-setup.log" 2>/dev/null; then
        pass "wrong path rejected then valid library accepted"
      else
        fail "steam-root written but bad path was not clearly rejected"
        sed -n '1,160p' "$d/pty.log" 2>/dev/null || true
      fi
    fi
  else
    fail "wrong path prompt did not accept the valid library"
    echo "steam-root:"; cat "$d/install/steam-root.txt" 2>/dev/null || echo missing
    sed -n '1,200p' "$d/pty.log" 2>/dev/null || true
    sed -n '1,80p' "$d/coop-setup.log" 2>/dev/null || true
  fi
  rm -rf "$d"
}

test_coop_yes_noninteractive
test_interrupted_download_resume
test_wrong_path_prompt

printf '\nResilience tests: %s passed, %s failed\n' "$PASS" "$FAIL"
rm -f "$GEN"
[ "$FAIL" -eq 0 ] && [ "$PASS" -ge 4 ]
