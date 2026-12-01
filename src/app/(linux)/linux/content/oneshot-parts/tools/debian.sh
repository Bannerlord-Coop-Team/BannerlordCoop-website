# ---- tools + Steam -----------------------------------------------------------
need_tools=0
have curl || need_tools=1
have python3 || need_tools=1
have ss || need_tools=1
{ have 7z || have 7zz || have 7za; } || need_tools=1
if [ "$need_tools" = 1 ]; then
  say "Installing tools (sudo)"
  as_root apt-get update
  as_root apt-get install -y curl ca-certificates p7zip-full iproute2 python3
else
  note "curl, 7-Zip, python3 and ss are already installed."
fi
if steam_present; then note "Steam is already installed."; else
  say "Installing Steam (contrib + non-free + i386, sudo)"
  as_root dpkg --add-architecture i386
  if ! grep -rqsE '(^|[ :])contrib( |$)' /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources 2>/dev/null; then
    for f in /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources; do
      [ -f "$f" ] || continue
      as_root sed -i -E 's/^(Components:.* main)( .*)?$/\1 contrib non-free\2/; s/^(deb .* main)( .*)?$/\1 contrib non-free\2/' "$f"
    done
  fi
  as_root apt-get update
  as_root apt-get install -y steam-installer
fi

