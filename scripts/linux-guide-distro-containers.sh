#!/usr/bin/env bash
# Throwaway container runs of each distro's guide script path.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGDIR="${LINUX_CONTAINER_LOG:-/tmp/linux-guide-containers}"
mkdir -p "$LOGDIR"
if ! command -v podman >/dev/null 2>&1 && ! command -v docker >/dev/null 2>&1; then
  echo "SKIP no podman or docker on this machine"
  exit 0
fi
ENGINE=podman
command -v podman >/dev/null 2>&1 || ENGINE=docker

# snippet for config test
SNIP="$LOGDIR/snippets"
mkdir -p "$SNIP"
python3 - <<PY
import json, pathlib
p=pathlib.Path("$ROOT/src/app/(linux)/linux/content/snippets.json")
d=json.loads(p.read_text())
path=pathlib.Path("$SNIP/code-server-config-json-2242099")
path.write_text(d["code-server-config-json-2242099"])
PY

declare -A IMAGES=(
  [ubuntu]=docker.io/library/ubuntu:24.04
  [debian]=docker.io/library/debian:12
  [fedora]=docker.io/library/fedora:41
  [arch]=docker.io/library/archlinux:latest
  [suse]=docker.io/opensuse/tumbleweed
)
# Optional images, tried and skipped if missing
declare -A OPTIONAL=(
  [nix]=docker.io/nixos/nix
  [suse-leap]=docker.io/opensuse/leap:15.6
)

fail=0
run_one() {
  local id="$1" image="$2" optional="${3:-0}"
  local out="$LOGDIR/$id.log"
  echo "===== $id ($image)"
  if ! "$ENGINE" image exists "$image" 2>/dev/null; then
    if ! "$ENGINE" pull "$image" >"$LOGDIR/pull-$id.log" 2>&1; then
      if [ "$optional" = 1 ]; then
        echo "SKIP $id no image $image"
        return 0
      fi
      echo "FAIL $id could not pull $image"
      fail=$((fail+1))
      return 0
    fi
  fi
  # Arch needs a keyring; use --init for a real PID 1
  if ! "$ENGINE" run --rm --init --tmpfs /tmp:rw,exec,mode=1777 \
      -v "$ROOT/public/linux/scripts:/guide/scripts:ro,Z" \
      -v "$SNIP:/guide/snippets:ro,Z" \
      -v "$ROOT/scripts/linux-guide-container-guest.sh:/guide/guest.sh:ro,Z" \
      -e GUIDE_SCRIPTS=/guide/scripts \
      -e GUIDE_SNIPPETS=/guide/snippets \
      "$image" bash /guide/guest.sh "$id" >"$out" 2>&1; then
    echo "FAIL $id (see $out)"
    tail -n 20 "$out" | sed 's/^/  /'
    fail=$((fail+1))
  else
    echo "PASS $id"
    grep '^STEP ' "$out" | sed 's/^/  /'
  fi
}

for id in ubuntu debian fedora arch suse; do
  run_one "$id" "${IMAGES[$id]}" 0
done
run_one nix "${OPTIONAL[nix]}" 1
run_one suse-leap "${OPTIONAL[suse-leap]}" 1

echo "CONTAINER_RUNS done, failures=$fail"
exit "$fail"
