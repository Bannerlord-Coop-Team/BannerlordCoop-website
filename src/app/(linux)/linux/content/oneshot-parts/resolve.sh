# ---- 3. resolve + download + verify ----------------------------------------
say "Finding the Co-op release"
mkdir -p "$COOP_DIR/downloads"
CACHED="$COOP_DIR/downloads/RESOLVED.txt"
TAG=""
if [ -z "${COOP_VERSION:-}" ] && [ -f "$CACHED" ]; then
  IFS=$'\t' read -r TAG CLIENT_NAME CLIENT_URL CLIENT_SHA SERVER_NAME SERVER_URL SERVER_SHA <"$CACHED"
  if [ -n "$TAG" ] && [ -n "$CLIENT_NAME" ] && [ -n "$CLIENT_URL" ] && [ -n "$CLIENT_SHA" ] &&      [ -n "$SERVER_NAME" ] && [ -n "$SERVER_URL" ] && [ -n "$SERVER_SHA" ]; then
    note "Using the cached release $TAG."
  else
    TAG=""
  fi
fi
if [ -z "$TAG" ]; then
RESOLVED="$(python3 - "${COOP_VERSION:-}" <<'PY'
import json, re, sys, urllib.request, urllib.error
want = sys.argv[1].strip()
API = "https://api.github.com/repos/Bannerlord-Coop-Team/BannerlordCoop/releases/"
OK_HOST = re.compile(r"^https://([a-z0-9.-]+\.)?(github\.com|githubusercontent\.com|r2\.dev)/")
def get(url):
    headers = {"User-Agent": "coop-linux-guide", "Accept": "application/vnd.github+json"}
    tok = __import__("os").environ.get("GITHUB_TOKEN")
    if tok:
        headers["Authorization"] = "Bearer " + tok
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)
try:
    rel = get(API + ("tags/v" + want.lstrip("v") if want else "latest"))
except urllib.error.HTTPError as e:
    if e.code in (403, 429):
        sys.exit("GitHub is rate-limiting this network (HTTP %s). Wait an hour, set GITHUB_TOKEN, or download the files from https://github.com/Bannerlord-Coop-Team/BannerlordCoop/releases." % e.code)
    sys.exit("GitHub answered HTTP %s. Check that the release exists, or download the files from the releases page." % e.code)
except urllib.error.URLError:
    sys.exit("Cannot reach api.github.com. Check your network and try again.")
tag, body, assets = rel.get("tag_name", ""), rel.get("body") or "", rel.get("assets") or []
found = {}
man_url = next((a["browser_download_url"] for a in assets if a["name"] == "manifest.json"), "")
if not man_url:
    m = re.search(r"https://[^\s)\"]+/manifest\.json", body)
    man_url = m.group(0) if m else ""
if man_url:
    try:
        man = get(man_url)
        for key, slot in (("client", "client"), ("windows", "server")):
            if man.get(key):
                found[slot] = (man[key]["name"], man[key]["url"], man[key].get("sha256", ""))
        tag = man.get("tag") or tag
    except Exception:
        pass
for name, url, sha in re.findall(r"\[Download ([^\]]+)\]\((https://[^)]+)\)\s*Size: \d+ bytes\. SHA-256: `([0-9a-f]{64})`", body):
    found.setdefault("server" if "DedicatedServer" in name else "client", (name, url, sha))
for slot in ("client", "server"):
    if slot not in found:
        sys.exit("Could not find the %s download in release %s." % (slot, tag))
    name, url, sha = found[slot]
    if not OK_HOST.match(url) or not re.fullmatch(r"[A-Za-z0-9._-]+", name) or not re.fullmatch(r"[0-9a-f]{64}", sha or ""):
        sys.exit("Refusing the %s download: unexpected host, file name or missing SHA-256." % slot)
print("\t".join([tag, *found["client"], *found["server"]]))
PY
)" || fail "Could not resolve the Co-op release." \
  "The GitHub release metadata could not be read (network, rate limit, or a missing asset)." \
  "Check the network or https://github.com/Bannerlord-Coop-Team/BannerlordCoop/releases, then: $(resume_cmd)"
IFS=$'\t' read -r TAG CLIENT_NAME CLIENT_URL CLIENT_SHA SERVER_NAME SERVER_URL SERVER_SHA <<<"$RESOLVED"
  printf '%s\n' "$RESOLVED" > "$CACHED"
fi

say "Co-op release $TAG"
mkdir -p "$COOP_DIR/downloads"
fetch() {  # fetch NAME URL SHA  (resumes, verifies, retries with backoff, skips when already good)
  local f="$COOP_DIR/downloads/$1" attempt delay action
  if [ -f "$f" ] && printf '%s  %s\n' "$3" "$f" | sha256sum --check --status; then
    note "$1 already downloaded and verified."
    return 0
  fi
  while :; do
    attempt=0
    delay=2
    while [ "$attempt" -lt 5 ]; do
      attempt=$((attempt + 1))
      note "Downloading $1 (attempt $attempt of 5) ..."
      log_line "curl fetch $1 attempt=$attempt (url host only, no token)"
      if curl -fL --retry 2 --retry-delay "$delay" -C - --progress-bar -o "$f.part" "$2"; then
        if [ -f "$f.part" ] && printf '%s  %s\n' "$3" "$f.part" | sha256sum --check --status; then
          mv -f "$f.part" "$f"
          note "$1 verified (SHA-256)."
          return 0
        fi
        note "The download finished but the SHA-256 checksum did not match (attempt $attempt)."
      else
        note "Download attempt $attempt failed."
      fi
      if [ "$attempt" -lt 5 ]; then
        note "Waiting ${delay}s before retrying..."
        sleep "$delay"
        delay=$((delay * 2))
      fi
    done
    action="$(ask_fetch_action)"
    case "$action" in
      retry) note "Retrying $1 from the prompt." ;;
      skip)
        note "Skipping $1. Re-run with --resume to finish this file."
        if [ -n "${SERVER_NAME:-}" ] && [ "$1" = "$SERVER_NAME" ]; then COOP_SKIP_SERVER=1; fi
        return 0
        ;;
      *)
        fail "Download of $1 failed." \
          "The file could not be fetched, or its SHA-256 did not match, after several retries." \
          "Check the network, delete $f.part if it is stuck, then: $(resume_cmd)"
        ;;
    esac
  done
}
fetch "$CLIENT_NAME" "$CLIENT_URL" "$CLIENT_SHA"
if [ "${COOP_SKIP_SERVER:-0}" != 1 ]; then fetch "$SERVER_NAME" "$SERVER_URL" "$SERVER_SHA"; fi
if [ -f "$COOP_DIR/downloads/$CLIENT_NAME" ] && { [ "${COOP_SKIP_SERVER:-0}" = 1 ] || [ -f "$COOP_DIR/downloads/$SERVER_NAME" ]; }; then
  mark_done "downloads"
fi

