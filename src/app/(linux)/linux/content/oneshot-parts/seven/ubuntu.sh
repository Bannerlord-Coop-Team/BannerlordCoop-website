# ---- 2. 7-Zip (needed for the server archive) -------------------------------
SEVENZ=""
find_7z() { SEVENZ=""; for c in 7zz 7z 7za; do if have "$c"; then SEVENZ="$c"; return 0; fi; done; return 1; }
find_7z || die "7-Zip (7z) is missing after install."
