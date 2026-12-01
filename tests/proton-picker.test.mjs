import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const published = join(root, "public/linux/scripts/code-proton-82795168.sh");

const skipUnlessLinux = { skip: process.platform !== "linux" && "Run on Linux or WSL." };

function writeExecutable(path, body = "#!/bin/sh\nexit 0\n") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
    chmodSync(path, 0o755);
    return path;
}

function addProton(steamroot, folder, { tool = false } = {}) {
    const base = tool
        ? join(steamroot, "compatibilitytools.d", folder)
        : join(steamroot, "steamapps/common", folder);
    return writeExecutable(join(base, "proton"));
}

function recordPrefix(steamroot, protonPath) {
    const prefix = join(steamroot, "steamapps/compatdata/261550");
    mkdirSync(prefix, { recursive: true });
    const folder = dirname(protonPath);
    const name = folder.split("/").pop();
    writeFileSync(join(prefix, "version"), `${name}\n`);
    const fonts = join(folder, "files/share/fonts");
    mkdirSync(fonts, { recursive: true });
    writeFileSync(
        join(prefix, "config_info"),
        `${name}\n${fonts}/\n${join(folder, "files/lib/")}\n`,
    );
}

function addSteamclient(steamroot) {
    writeExecutable(join(steamroot, "linux64/steamclient.so"), "fake-so");
    writeExecutable(join(steamroot, "linux32/steamclient.so"), "fake-so");
}

function wrapScript(dest) {
    const text = readFileSync(published, "utf8").replace(
        /exec "\$PROTON" run .*/,
        'printf "PROTON=%s\\n" "$PROTON"\nexit 0',
    );
    writeFileSync(dest, text);
    chmodSync(dest, 0o755);
}

function makeHome() {
    const home = mkdtempSync(join(tmpdir(), "proton-picker-"));
    const steamroot = join(home, ".local/share/Steam");
    mkdirSync(join(steamroot, "steamapps"), { recursive: true });
    mkdirSync(join(home, "Games/BannerlordCoop/server"), { recursive: true });
    writeFileSync(join(home, "Games/BannerlordCoop/server/BannerlordCoopServer.exe"), "fake");
    wrapScript(join(home, "code-proton.sh"));
    return { home, steamroot, script: join(home, "code-proton.sh") };
}

function runPicker(home, extraEnv = {}) {
    const env = { ...process.env, ...extraEnv, HOME: home, LANG: "C" };
    delete env.PROTON;
    delete env.STEAMROOT;
    delete env.STEAM_COMPAT_DATA_PATH;
    delete env.STEAM_COMPAT_CLIENT_INSTALL_PATH;
    return spawnSync("bash", [join(home, "code-proton.sh")], {
        encoding: "utf8",
        env,
        timeout: 10_000,
    });
}

function picked(result) {
    const line = (result.stdout || "").split("\n").find((row) => row.startsWith("PROTON="));
    return line ? line.slice("PROTON=".length) : "";
}

test("recorded config_info Proton wins over a newer GE build and Experimental", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addSteamclient(steamroot);
        const recorded = addProton(steamroot, "GE-Proton10-34", { tool: true });
        addProton(steamroot, "GE-Proton11-11", { tool: true });
        addProton(steamroot, "Proton 10.0");
        addProton(steamroot, "Proton - Experimental");
        addProton(steamroot, "Proton Hotfix");
        recordPrefix(steamroot, recorded);
        const result = runPicker(home);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(picked(result), recorded);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test("newest GE-Proton is preferred over official numbered Proton when no prefix is recorded", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addSteamclient(steamroot);
        addProton(steamroot, "GE-Proton10-34", { tool: true });
        const newestGe = addProton(steamroot, "GE-Proton11-11", { tool: true });
        addProton(steamroot, "Proton 10.0");
        addProton(steamroot, "Proton 9.0 (Beta)");
        addProton(steamroot, "Proton - Experimental");
        addProton(steamroot, "Proton Hotfix");
        const result = runPicker(home);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(picked(result), newestGe);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test("never auto-picks Experimental or Hotfix; official numbered Proton is used instead", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addSteamclient(steamroot);
        addProton(steamroot, "Proton - Experimental");
        addProton(steamroot, "Proton Hotfix");
        const official = addProton(steamroot, "Proton 10.0");
        const result = runPicker(home);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(picked(result), official);
        assert.match(picked(result), /Proton 10\.0\/proton$/);
        assert.doesNotMatch(picked(result), /Experimental|Hotfix/);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test("Experimental and Hotfix alone are not auto-selected", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addSteamclient(steamroot);
        addProton(steamroot, "Proton - Experimental");
        addProton(steamroot, "Proton Hotfix");
        const result = runPicker(home);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /No Proton found/);
        assert.equal(picked(result), "");
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test("creates the usual ~/.steam steamclient links when the library is in STEAMROOT", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addSteamclient(steamroot);
        const official = addProton(steamroot, "Proton 10.0");
        assert.equal(existsSync(join(home, ".steam/sdk64/steamclient.so")), false);
        const result = runPicker(home);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(picked(result), official);
        assert.equal(existsSync(join(home, ".steam/sdk64/steamclient.so")), true);
        assert.equal(existsSync(join(home, ".steam/sdk32/steamclient.so")), true);
        assert.equal(existsSync(join(home, ".steam/steam")), true);
        assert.equal(existsSync(join(home, ".steam/root")), true);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test("exits with a clear error when steamclient is missing", skipUnlessLinux, () => {
    const { home, steamroot } = makeHome();
    try {
        addProton(steamroot, "Proton 10.0");
        const result = runPicker(home);
        assert.equal(result.status, 1);
        assert.match(
            result.stderr,
            /Steam's steamclient library was not found at \$HOME\/\.steam\/sdk64\/steamclient\.so\. Start Steam once as this user, then try again\./,
        );
        assert.equal(existsSync(join(home, ".steam/sdk64/steamclient.so")), false);
        assert.equal(picked(result), "");
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});
