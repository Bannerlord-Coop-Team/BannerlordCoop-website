# ---- 2. 7-Zip (needed for the server archive) -------------------------------
SEVENZ=""
find_7z() { SEVENZ=""; for c in 7zz 7z 7za; do if have "$c"; then SEVENZ="$c"; return 0; fi; done; return 1; }
install_7z_user() {  # official 7-Zip release from github.com/ip7z/7zip, SHA-256 checked, installed into ~/.local/bin
  mkdir -p "$HOME/.local/bin"
  local info; info="$(python3 - <<'PY'
import json, re, urllib.request
req = urllib.request.Request("https://api.github.com/repos/ip7z/7zip/releases/latest", headers={"User-Agent": "coop-linux-guide"})
rel = json.load(urllib.request.urlopen(req, timeout=60))
for a in rel["assets"]:
    if re.fullmatch(r"7z\d+-linux-x64\.tar\.xz", a["name"]) and (a.get("digest") or "").startswith("sha256:"):
        print(a["browser_download_url"], a["digest"][7:]); break
PY
)"
  [ -n "$info" ] || die "Could not find the official 7-Zip download."
  local url sha t; url="${info% *}"; sha="${info#* }"; t="$(mktemp -d)"
  curl -fsSL --retry 3 -o "$t/7z.tar.xz" "$url"
  printf '%s  %s\n' "$sha" "$t/7z.tar.xz" | sha256sum --check --status || die "7-Zip checksum mismatch."
  tar -xJf "$t/7z.tar.xz" -C "$t" 7zz && install -m 755 "$t/7zz" "$HOME/.local/bin/7zz"
  rm -rf "$t"
}
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac
find_7z || { say "Installing 7-Zip for your user (no root)"; install_7z_user; find_7z || die "7-Zip install failed."; }
note "7-Zip: $SEVENZ"

