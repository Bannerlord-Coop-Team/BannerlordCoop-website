# Validated outline (guide tests): WineHQ Wine 11.0 + Xvfb.
# Stock Debian Wine 8.0 failed SERVING (stack overflow) — do not use apt "wine" 8.x as E2E.
# Players have reported WineHQ Wine 11.0 with this outline. Distro Wine 8 packages have been reported not to serve.
# Build/run from a complete DedicatedServer Workshop/GitHub layout (not a lone exe).
# Option A — pin the tested image (amd64):
FROM docker.io/tianon/wine:11.0.0
USER root
RUN apt-get update && apt-get install -y --no-install-recommends     xvfb xauth ca-certificates winbind && rm -rf /var/lib/apt/lists/*
# Option B — Debian trixie + WineHQ winehq-stable (= 11.0.0 when validated):
# follow https://gitlab.winehq.org/wine/wine/-/wikis/Debian-Ubuntu then install winehq-stable xvfb winbind
ENV WINEPREFIX=/data/pfx WINEARCH=win64 WINEDLLOVERRIDES=mscoree,mshtml=
WORKDIR /server
# Prefer: wineboot -u once on a fresh prefix, then:
CMD ["xvfb-run", "-a", "-s", "-screen 0 1024x768x24 -extension MIT-SHM",      "wine", "BannerlordCoopServer.exe", "--data-dir", "/data", "--no-watchdog"]