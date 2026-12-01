"""Run the real interactive installer with local HTTP fixtures and real 7-Zip.

No credentials, network, Wine or game install are used. PATH stubs replace curl,
the browser and poll delays and inject cp, rm and mv faults; a fixture /proc adds processes.
"""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import shutil
import subprocess
import tempfile
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[1]
INSTALLER = Path(os.environ.get("COOP_TEST_INSTALLER", ROOT / "installer/install-linux.sh"))
GATEWAY = "https://nightly.bannerlordcoop.com"
HEAD = "a" * 40
TOKEN = {"access_token": "T" * 43, "token_type": "Bearer"}
COOP_DLL = "Coop/bin/Win64_Shipping_Client/Coop.Core.dll"
SERVER_DLL = "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Windows.dll"
BASE_FILES = {
    "engine/bin/Win64_Shipping_Server/TaleWorlds.Starter.DotNetCore.dll": "engine",
    "engine/Modules/Native/SubModule.xml": "native",
}
UPDATE_FILES = {
    "BannerlordCoopServer.exe": "server",
    "engine/Modules/Coop/SubModule.xml": "coop",
    "engine/Modules/Coop/bin/Win64_Shipping_Server/Coop.Core.dll": "coop-dll",
    "engine/Modules/DedicatedServer.Windows/SubModule.xml": "server-module",
    SERVER_DLL: "server-dll",
    "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Core.dll": "core",
    "engine/bin/Win64_Shipping_Server/DedicatedServer.Core.dll": "core",
    "release-info.txt": "release",
    "server-data/mod-config.json": "default-config",
    "server-data/Game Saves/default_new_game.sav": "default-save",
}
# Server GUI ships with its Electron runtime at the release root, beside the
# client modules players can add to.
MANAGER_FILES = {
    "ServerGUI.exe": "manager",
    "ffmpeg.dll": "ffmpeg",
    "resources/app/main.js": "app",
    "ClientModules/CoodszImageExporter/SubModule.xml": "exporter",
}
CUSTOM_MODULE = "ClientModules/MyCustomMod/SubModule.xml"
RENAMED = ("ServerTUI.exe", "ServerGUI.exe")
# Every file the installer's stage check needs besides the launcher.
ENGINE_FILES = {
    "engine/bin/Win64_Shipping_Server/TaleWorlds.Starter.DotNetCore.dll": "engine",
    "engine/Modules/Native/SubModule.xml": "native",
    "engine/Modules/Coop/SubModule.xml": "coop",
    "engine/Modules/Coop/bin/Win64_Shipping_Server/Coop.Core.dll": "coop-dll",
    "engine/Modules/DedicatedServer.Windows/SubModule.xml": "server-module",
    "engine/Modules/DedicatedServer.Windows/bin/Win64_Shipping_Server/DedicatedServer.Windows.dll": "server-dll",
}

CURL = r'''#!/usr/bin/env python3
import fcntl, json, os, pathlib, sys
root = pathlib.Path(os.environ["COOP_FIXTURES"])
config = json.loads((root / "http.json").read_text())
args = sys.argv[1:]
url = args[-1]
# Session POSTs put form arguments after the URL.
url = next((arg for arg in args if arg.startswith("https://")), url)
with (root / "requests.jsonl").open("a") as handle:
    handle.write(json.dumps(url) + "\n")
status, body = 200, None
if url.endswith("/v1/device/sessions"):
    body = config["session"]
elif url.endswith("/v1/device/token"):
    counter = root / "polls"
    count = int(counter.read_text()) if counter.exists() else 0
    status, body = config["polls"][min(count, len(config["polls"]) - 1)]
    counter.write_text(str(count + 1))
else:
    assert "Authorization: Bearer " + "T" * 43 in args, "Missing fixture authorization"
    if "/v1/manifests/" in url:
        body = config["manifest"]
    elif url in config["artifacts"]:
        body = (root / config["artifacts"][url]).read_bytes()
    else:
        status, body = 404, {"error": "unexpected_fixture_url"}
    link_on = os.environ.get("COOP_LINK_ON")
    if link_on and url.endswith(link_on):
        # A link appears in a save folder while the installer downloads.
        late = pathlib.Path(os.environ["COOP_LINK_PATH"])
        if not late.is_symlink():
            late.symlink_to(os.environ["COOP_LINK_TARGET"])
    lock = os.environ.get("COOP_EXPECT_HELD_LOCK")
    if lock and url.endswith("/server-update.7z"):
        with open(lock, "ab") as probe:
            try:
                fcntl.flock(probe, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                pass
            else:
                sys.exit("The installer released its lock before the download.")
    legacy = os.environ.get("COOP_EXPECT_HELD_LEGACY_LOCK")
    if legacy and url.endswith("/server-update.7z"):
        try:
            os.mkdir(legacy)
        except FileExistsError:
            pass
        else:
            sys.exit("An older installer could lock this folder during the download.")
    starts_on = os.environ.get("COOP_SERVER_STARTS_ON")
    if starts_on and url.endswith(starts_on):
        # The server starts while the installer downloads.
        started = pathlib.Path(os.environ["BANNERLORDCOOP_INSTALLER_PROC_ROOT"]) / "555"
        started.mkdir(exist_ok=True)
        (started / "cmdline").write_bytes(b"Z:\\srv\\coop\\ServerTUI.exe\0")
if not isinstance(body, bytes):
    body = json.dumps(body).encode()
if "-o" in args:
    pathlib.Path(args[args.index("-o") + 1]).write_bytes(body)
else:
    sys.stdout.buffer.write(body)
if "-w" in args:
    sys.stdout.write(str(status))
if status >= 400 and any(arg.startswith("-") and "f" in arg and not arg.startswith("--") for arg in args):
    sys.exit(22)
'''

COPY = r'''#!/usr/bin/env python3
import os, pathlib, signal, subprocess, sys
source = sys.argv[-2]
if source.endswith("/server-data/.") and os.environ.get("COOP_STAGING_ADDS"):
    # Something appears while the installer stages the server data.
    added = pathlib.Path(os.environ["COOP_STAGING_ADDS"])
    added.parent.mkdir(parents=True, exist_ok=True)
    if os.environ.get("COOP_STAGING_LINK_TO"):
        added.symlink_to(os.environ["COOP_STAGING_LINK_TO"])
    else:
        added.write_text("added")
if "/update-stage/" in source and source.endswith(os.environ.get("COOP_INTERRUPT_COPY", "NO_MATCH")):
    # Ctrl+C reaches the installer and this copy together.
    os.kill(os.getppid(), signal.SIGINT)
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    os.kill(os.getpid(), signal.SIGINT)
if "/update-stage/" in source and source.endswith(os.environ.get("COOP_CORRUPT_COPY", "NO_MATCH")):
    # A copy with the same size but other bytes, like a file robocopy skipped.
    result = subprocess.run(["/bin/cp", *sys.argv[1:]])
    target = pathlib.Path(sys.argv[-1])
    target.write_bytes(bytes(byte ^ 1 for byte in target.read_bytes()))
    sys.exit(result.returncode)
if "/update-stage/" in source and source.endswith(os.environ.get("COOP_FAIL_COPY", "NO_MATCH")):
    # Fail after touching the current target, not only before the copy starts.
    target = pathlib.Path(sys.argv[-1])
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("partial-copy")
    sys.exit(1)
if "/.bannerlordcoop-rollback-" in source and source.endswith(os.environ.get("COOP_FAIL_RESTORE", "NO_MATCH")):
    sys.exit(1)
os.execv("/bin/cp", ["cp", *sys.argv[1:]])
'''

RM = r'''#!/usr/bin/env python3
import os, sys
# A file that can't go, such as one a program holds, leaves its folder behind.
if any(arg.endswith(os.environ.get("COOP_FAIL_RM", "NO_MATCH")) for arg in sys.argv[1:]):
    sys.exit(1)
os.execv("/bin/rm", ["rm", *sys.argv[1:]])
'''

MV = r'''#!/usr/bin/env python3
import os, pathlib, sys
source, target = sys.argv[-2], sys.argv[-1]
if target == os.environ.get("COOP_RECREATE_AFTER_CLEAR"):
    # Another program puts back the previous install just before the live server is moved.
    pathlib.Path(target).mkdir()
if source.endswith(os.environ.get("COOP_FAIL_MV_CLEAN", "NO_MATCH")):
    # A rename that fails before it changes anything.
    sys.exit(1)
if source.endswith(os.environ.get("COOP_FAIL_MV", "NO_MATCH")):
    # A move across file systems that stops part way leaves part of the target.
    pathlib.Path(target).mkdir(parents=True, exist_ok=True)
    (pathlib.Path(target) / "partial").write_text("partial")
    sys.exit(1)
if source.endswith(os.environ.get("COOP_MV_RACE", "NO_MATCH")):
    # Something takes the target's place after the installer checked it was free.
    pathlib.Path(target).mkdir(parents=True, exist_ok=True)
os.execv("/bin/mv", ["mv", *sys.argv[1:]])
'''

MKTEMP = r'''#!/usr/bin/env python3
import os, sys
# A folder the installer can't create, such as one on a read only disk.
if any(os.environ.get("COOP_FAIL_MKTEMP", "NO_MATCH") in arg for arg in sys.argv[1:]):
    sys.exit(1)
os.execv("/usr/bin/mktemp", ["mktemp", *sys.argv[1:]])
'''

SHA256SUM = r'''#!/usr/bin/env python3
import os, sys
# A read that fails, such as a file another program holds, on the file this test names.
if len(sys.argv) == 1 and os.readlink("/proc/self/fd/0").endswith(os.environ.get("COOP_FAIL_SHA", "NO_MATCH")):
    sys.exit(1)
os.execv("/usr/bin/sha256sum", ["sha256sum", *sys.argv[1:]])
'''


class LinuxInstallerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="coop-linux-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.home = self.root / "home"
        self.modules = self.home / ".local/share/Steam/steamapps/common/Mount & Blade II Bannerlord/Modules"
        (self.modules / "Native").mkdir(parents=True)
        (self.modules / "Native/SubModule.xml").write_text("native")
        (self.modules.parent / "bin/Win64_Shipping_Client").mkdir(parents=True)
        self.server = self.home / "Downloads/BannerlordCoop Dedicated Server"
        self.write_executable("curl", CURL)
        self.write_executable("xdg-open", "#!/bin/sh\nexit 0\n")
        self.write_executable("sleep", "#!/bin/sh\nexit 0\n")
        # The running server check reads command lines from here instead of /proc.
        self.proc = self.root / "proc"
        self.proc.mkdir()
        self.env = {
            **os.environ,
            "HOME": str(self.home),
            "TMPDIR": str(self.root),
            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
            "COOP_FIXTURES": str(self.root),
            "BANNERLORDCOOP_INSTALLER_PROC_ROOT": str(self.proc),
            "BANNERLORDCOOP_INSTALLER_LAUNCHER": "1",
        }
        self.config = {
            "session": {
                "device_code": "D" * 43,
                "user_code": "ABCD-2345",
                "verification_uri": GATEWAY + "/activate?code=ABCD-2345",
                "interval": 3,
                "expires_in": 600,
            },
            "polls": [[200, TOKEN]],
            "artifacts": {},
            "manifest": {
                "version": 2,
                "kind": "bannerlordcoop-nightly-publication",
                "releaseDate": "2026-09-04",
                "builtAt": "2026-09-04T12:34:56Z",
                "headSha": HEAD,
                "serverSha": "c" * 40,
                "clientRunId": "12345678901",
                "serverRunId": "12345678902",
                "container": {
                    "repository": "ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server",
                    "manifestDigest": "sha256:" + "9" * 64,
                    "digestReference": "ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server@sha256:" + "9" * 64,
                    "immutableReference": "ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server:nightly-" + "c" * 12 + "-" + "a" * 12 + "-" + "9" * 64,
                },
            },
        }
        self.client = self.archive("client", {"Coop/SubModule.xml": "module", COOP_DLL: "new-client"})
        self.set_client_url(GATEWAY + f"/v1/artifacts/nightly/clients/{HEAD}/{self.client['sha256']}/Coop.7z")
        self.config["manifest"]["client"] = self.client
        # Client-only manifests still carry the complete, validated release metadata.
        self.configure_server()

    def write_executable(self, name, text):
        path = self.bin / name
        path.write_text(text)
        path.chmod(0o755)

    def archive(self, name, files):
        path = self.root / (name + ".7z")
        # 7-Zip detects the format by bytes; ZIP fixtures avoid a packing dependency.
        with zipfile.ZipFile(path, "w") as archive:
            for filename, contents in files.items():
                archive.writestr(filename, contents)
        data = path.read_bytes()
        return {"fileName": path.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}

    def set_client_url(self, url):
        self.client["publicUrl"] = url
        self.config["artifacts"][url] = "client.7z"

    def configure_server(self, incremental=True, revision="first", launchers=("BannerlordCoopServer.exe",)):
        # Releases before the rename ship BannerlordCoopServer.exe; later ones ship ServerTUI.exe and ServerGUI.exe.
        update_files = {key: value + revision for key, value in UPDATE_FILES.items() if key != "BannerlordCoopServer.exe"}
        update_files.update({name: "server" + revision for name in launchers if name != "ServerGUI.exe"})
        if "ServerGUI.exe" in launchers:
            update_files.update({name: value + revision for name, value in MANAGER_FILES.items()})
        server = self.archive("server", {**BASE_FILES, **update_files})
        server["publicUrl"] = GATEWAY + f"/v1/artifacts/nightly/windows/full/{HEAD}/{'c' * 40}/{server['sha256']}/BannerlordCoop-DedicatedServer-Win64.7z"
        self.config["artifacts"][server["publicUrl"]] = "server.7z"
        if incremental:
            base = self.archive("server-base", BASE_FILES)
            update = self.archive("server-update", update_files)
            base["publicUrl"] = GATEWAY + f"/v1/artifacts/windows/base/v1/{'b' * 64}/{base['sha256']}/server-base.7z"
            update["publicUrl"] = GATEWAY + f"/v1/artifacts/nightly/windows/updates/{HEAD}/{'c' * 40}/{update['sha256']}/server-update.7z"
            for part in [base, update]:
                self.config["artifacts"][part["publicUrl"]] = part["fileName"]
            server["incremental"] = {
                "version": 1, "layout": "base-overlay-v1", "baseFingerprint": "b" * 64,
                "base": base, "update": update, "compatibleBaseFingerprints": [],
            }
        self.config["manifest"]["server"] = server
        return server

    def run_installer(self, choice=1, success=True, answers="y\n" * 5):
        # Use real tools directly except where a test injects a fault.
        fault_tools = (
            ("cp", COPY, ("COOP_STAGING_ADDS", "COOP_INTERRUPT_COPY", "COOP_CORRUPT_COPY", "COOP_FAIL_COPY", "COOP_FAIL_RESTORE")),
            ("rm", RM, ("COOP_FAIL_RM",)),
            ("mv", MV, ("COOP_RECREATE_AFTER_CLEAR", "COOP_FAIL_MV_CLEAN", "COOP_FAIL_MV", "COOP_MV_RACE")),
            ("sha256sum", SHA256SUM, ("COOP_FAIL_SHA",)),
            ("mktemp", MKTEMP, ("COOP_FAIL_MKTEMP",)),
        )
        for command, stub, faults in fault_tools:
            if any(fault in self.env for fault in faults):
                self.write_executable(command, stub)
            else:
                (self.bin / command).unlink(missing_ok=True)
        (self.root / "http.json").write_text(json.dumps(self.config))
        (self.root / "requests.jsonl").write_text("")
        (self.root / "polls").unlink(missing_ok=True)
        primary, terminal = pty.openpty()
        try:
            process = subprocess.Popen(
                ["bash", str(INSTALLER)], stdin=terminal, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, env=self.env, text=True,
            )
            # Input is a terminal so real prompts/confirmations execute; output is
            # a pipe to disable progress animation and make failures readable.
            os.write(primary, (str(choice) + "\n" + answers).encode())
            try:
                output, _ = process.communicate(timeout=25)
            except subprocess.TimeoutExpired:
                process.kill()
                output, _ = process.communicate()
                self.fail("Installer timed out:\n" + output)
        finally:
            os.close(primary)
            os.close(terminal)
        if success:
            self.assertEqual(process.returncode, 0, output)
            self.assertIn("Installation complete!", output)
        else:
            self.assertNotEqual(process.returncode, 0, output)
            self.assertNotIn("Installation complete!", output)
        self.assertEqual(list(self.root.glob("bannerlordcoop-auth-*")), [], output)
        self.requests = [json.loads(line) for line in (self.root / "requests.jsonl").read_text().splitlines()]
        return output

    def legacy_client(self):
        self.set_client_url(GATEWAY + "/v1/artifacts/nightly/Coop.7z")

    def test_content_addressed_client_downloads_exact_manifest_url(self):
        self.run_installer()
        self.assertEqual((self.modules / COOP_DLL).read_text(), "new-client")
        self.assertIn(self.client["publicUrl"], self.requests)
        self.assertNotIn(GATEWAY + "/v1/artifacts/nightly/Coop.7z", self.requests)
        self.assertIn(GATEWAY + "/v1/manifests/release", self.requests)
        self.assertNotIn(GATEWAY + "/v1/manifests/client", self.requests)

    def test_legacy_client_still_installs(self):
        self.legacy_client()
        self.run_installer()
        self.assertEqual((self.modules / COOP_DLL).read_text(), "new-client")

    def test_wrong_client_identity_or_origin_is_rejected_before_download(self):
        valid = self.client["publicUrl"]
        for invalid in [
            valid.replace(HEAD, "d" * 40),
            valid.replace(self.client["sha256"], "d" * 64),
            valid.replace(GATEWAY, "https://example.com"),
            valid + "?download=1", valid + "#archive",
            valid.replace("https:", "http:"),
            valid.replace("/Coop.7z", "/../Coop.7z"),
        ]:
            with self.subTest(url=invalid):
                self.client["publicUrl"] = invalid
                output = self.run_installer(success=False)
                self.assertIn("client release metadata is invalid", output)
                self.assertFalse(any("/artifacts/" in url for url in self.requests))

    def test_pending_http_200_and_428_continue_until_authorized(self):
        self.legacy_client()
        self.config["polls"] = [[200, {"error": "authorization_pending"}], [428, {"error": "authorization_pending"}], [200, TOKEN]]
        self.run_installer()
        self.assertEqual((self.root / "polls").read_text(), "3")

    def test_auth_errors_stop_with_windows_messages(self):
        cases = [
            (200, {"error": "already_used"}, "already used"),
            (409, {}, "already used"),
            (200, {"error": "supporter_role_required"}, "access was denied"),
            (403, {}, "access was denied"),
            (200, {"error": "expired_token"}, "verification expired"),
            (401, {}, "verification expired"),
            (200, {"access_token": "AA" + "!" * 41, "token_type": "Bearer"}, "token is invalid"),
            (500, {}, "Could not check Discord verification"),
        ]
        for status, body, message in cases:
            with self.subTest(status=status, body=body):
                self.config["polls"] = [[status, body]]
                output = self.run_installer(success=False)
                self.assertIn(message, output)
                self.assertFalse(any("/manifests/" in url for url in self.requests))

    def test_invalid_device_code_is_rejected(self):
        self.config["session"]["device_code"] = "AAA" + "!" * 40
        self.assertIn("invalid response", self.run_installer(success=False))
        self.assertFalse(any("/token" in url for url in self.requests))

    def test_verification_uri_on_another_host_is_rejected(self):
        legacy = "https://bannerlordcoop-nightly-gateway.garrett-luskey.workers.dev"
        self.config["session"]["verification_uri"] = legacy + "/activate?code=ABCD-2345"
        self.assertIn("invalid response", self.run_installer(success=False))
        self.assertFalse(any("/token" in url for url in self.requests))

    def test_invalid_archive_names_and_incremental_version_are_rejected(self):
        for name in ["Coop/other.7z", "Coop\n.7z", "C" * 201 + ".7z"]:
            with self.subTest(name=name):
                self.client["fileName"] = name
                self.assertIn("client release metadata is invalid", self.run_installer(success=False))
        self.client["fileName"] = "Coop.7z"
        server = self.configure_server()
        del server["incremental"]["version"]
        self.assertIn("incremental Windows server release metadata is invalid", self.run_installer(choice=2, success=False))

    def test_build_timestamp_is_data_not_python_code(self):
        sentinel = self.root / "unexpected-code-execution"
        self.config["manifest"]["builtAt"] = "''';open(" + repr(str(sentinel)) + ",'w').write('bad');#"
        self.run_installer()
        self.assertFalse(sentinel.exists())

    def test_size_and_hash_failures_preserve_existing_client(self):
        target = self.modules / COOP_DLL
        target.parent.mkdir(parents=True)
        target.write_text("old-client")
        for data in [b"x", b"x" * self.client["bytes"]]:
            with self.subTest(size=len(data)):
                (self.root / "client.7z").write_bytes(data)
                self.run_installer(success=False)
                self.assertEqual(target.read_text(), "old-client")

    def test_server_and_client_install_together(self):
        server = self.configure_server()
        self.run_installer(choice=3)
        self.assertEqual((self.modules / COOP_DLL).read_text(), "new-client")
        self.assertEqual((self.server / SERVER_DLL).read_text(), "server-dllfirst")
        self.assertEqual((self.server / "BannerlordCoopServer.exe").read_text(), "serverfirst")
        self.assertIn(GATEWAY + "/v1/manifests/release", self.requests)
        self.assertIn(server["incremental"]["base"]["publicUrl"], self.requests)
        self.assertIn(server["incremental"]["update"]["publicUrl"], self.requests)
        self.assertNotIn(server["publicUrl"], self.requests)

    def test_full_only_server_metadata_is_rejected_before_download(self):
        self.configure_server(incremental=False)
        self.assertIn("incremental Windows server release metadata is invalid", self.run_installer(choice=2, success=False))
        self.assertFalse(any("/artifacts/" in url for url in self.requests))
        self.assertFalse(self.server.exists())

    def test_incremental_update_keeps_engine_saves_config_and_base_identity(self):
        self.configure_server()
        self.run_installer(choice=2)
        state_path = self.server / ".bannerlordcoop-install.json"
        installed = json.loads(state_path.read_text())
        (self.server / "server-data/mod-config.json").write_text("my-config")
        save = self.server / "server-data/Game Saves/my-save.sav"
        save.write_text("my-save")
        release = self.configure_server(revision="second", launchers=("ServerTUI.exe",))
        release["incremental"]["baseFingerprint"] = "c" * 64
        release["incremental"]["compatibleBaseFingerprints"] = [installed["baseFingerprint"]]
        self.run_installer(choice=2)
        updated = json.loads(state_path.read_text())
        self.assertEqual(updated["baseSha256"], installed["baseSha256"])
        self.assertEqual(updated["baseFingerprint"], "c" * 64)
        self.assertEqual((self.server / SERVER_DLL).read_text(), "server-dllsecond")
        self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serversecond")
        self.assertEqual((self.server / "server-data/mod-config.json").read_text(), "my-config")
        self.assertEqual(save.read_text(), "my-save")
        self.assertFalse(any("/windows/base/" in url for url in self.requests))
        self.assertIn("already up to date", self.run_installer(choice=2))
        self.assertFalse(any("/artifacts/" in url for url in self.requests))

    def seed_installed_server(self, launchers=("BannerlordCoopServer.exe",)):
        # Tests that start with an installed server exercise only the update under test.
        incremental = self.configure_server(launchers=launchers)["incremental"]
        with zipfile.ZipFile(self.root / "server.7z") as archive:
            archive.extractall(self.server)
        self.installed_update_sha = incremental["update"]["sha256"]
        (self.server / ".bannerlordcoop-install.json").write_text(json.dumps({
            "version": 1,
            "baseFingerprint": incremental["baseFingerprint"],
            "baseSha256": incremental["base"]["sha256"],
            "updateSha256": self.installed_update_sha,
        }))

    def prepare_update(self):
        self.seed_installed_server()
        self.configure_server(revision="second")
        return {str(p.relative_to(self.server)): p.read_bytes() for p in self.server.rglob("*") if p.is_file()}

    def assert_original_files(self, original):
        for path, contents in original.items():
            self.assertEqual((self.server / path).read_bytes(), contents, path)

    def test_partial_copy_failure_rolls_back_current_target_and_previous_targets(self):
        original = self.prepare_update()
        self.env["COOP_FAIL_COPY"] = SERVER_DLL
        self.assertIn("rolled back", self.run_installer(choice=2, success=False))
        self.assert_original_files(original)

    def test_marker_failure_rolls_back_updated_files(self):
        original = self.prepare_update()
        (self.server / ".bannerlordcoop-install.json.new").mkdir()
        self.assertIn("rolled back", self.run_installer(choice=2, success=False))
        self.assert_original_files(original)

    def old_install_with_manager(self, launchers=RENAMED):
        original = self.prepare_update()
        old_files = {
            "BannerlordCoopServerManager.exe": "old-manager",
            "resources/app/main.js": "old-app",
            CUSTOM_MODULE: "my-mod",
        }
        for name, contents in old_files.items():
            (self.server / name).parent.mkdir(parents=True, exist_ok=True)
            (self.server / name).write_text(contents)
            original[name] = contents.encode()
        self.configure_server(revision="second", launchers=launchers)
        return original

    def kept_rollback(self):
        kept = list(self.server.parent.glob(".bannerlordcoop-rollback-*"))
        self.assertEqual(len(kept), 1, kept)
        return kept[0]

    def test_renamed_server_updates_an_old_install_and_its_manager(self):
        self.old_install_with_manager()
        self.assertNotIn("unrelated files", self.run_installer(choice=2))
        self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serversecond")
        self.assertEqual((self.server / SERVER_DLL).read_text(), "server-dllsecond")
        for name, contents in MANAGER_FILES.items():
            self.assertEqual((self.server / name).read_text(), contents + "second", name)
        # The update replaces only the client module it ships.
        self.assertEqual((self.server / CUSTOM_MODULE).read_text(), "my-mod")
        self.assertFalse((self.server / "BannerlordCoopServer.exe").exists())
        self.assertFalse((self.server / "BannerlordCoopServerManager.exe").exists())
        self.assertEqual(list(self.server.parent.glob(".bannerlordcoop-installer-*")), [])
        # A folder with only the new names still counts as a server install.
        self.configure_server(revision="third", launchers=RENAMED)
        self.assertNotIn("unrelated files", self.run_installer(choice=2))
        self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serverthird")
        self.assertEqual((self.server / "ServerGUI.exe").read_text(), "managerthird")
        self.assertEqual((self.server / CUSTOM_MODULE).read_text(), "my-mod")

    def test_old_exes_stay_while_the_old_manager_cannot_go(self):
        # A release without Server GUI leaves the old manager, which only starts the old launcher.
        self.old_install_with_manager(launchers=("ServerTUI.exe",))
        self.run_installer(choice=2)
        self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serversecond")
        self.assertEqual((self.server / "BannerlordCoopServerManager.exe").read_text(), "old-manager")
        self.assertEqual((self.server / "BannerlordCoopServer.exe").read_text(), "serverfirst")
        # An old manager that can't be removed keeps the old launcher too.
        self.env["COOP_FAIL_RM"] = "/BannerlordCoopServerManager.exe"
        self.configure_server(revision="third", launchers=RENAMED)
        self.assertIn("Could not remove the old BannerlordCoopServerManager.exe", self.run_installer(choice=2))
        self.assertEqual((self.server / "ServerGUI.exe").read_text(), "managerthird")
        self.assertEqual((self.server / "BannerlordCoopServerManager.exe").read_text(), "old-manager")
        self.assertEqual((self.server / "BannerlordCoopServer.exe").read_text(), "serverfirst")

    def test_failed_manager_copy_rolls_back_the_renamed_update(self):
        original = self.old_install_with_manager()
        self.env["COOP_FAIL_COPY"] = "ffmpeg.dll"
        output = self.run_installer(choice=2, success=False)
        self.assertIn("rolled back", output)
        self.assertNotIn("could not be fully", output)
        self.assert_original_files(original)
        for name in ["ServerTUI.exe", "ServerGUI.exe", "ffmpeg.dll", "ClientModules/CoodszImageExporter"]:
            self.assertFalse((self.server / name).exists(), name)
        self.assertEqual(list(self.server.parent.glob(".bannerlordcoop-installer-*")), [])

    def test_folder_that_will_not_go_fails_the_update_before_the_copy(self):
        self.old_install_with_manager()
        self.env["COOP_FAIL_RM"] = "/resources"
        output = self.run_installer(choice=2, success=False)
        self.assertIn("Could not remove the old resources", output)
        self.assertFalse((self.server / "resources/resources").exists())
        self.assertFalse((self.server / "resources/app/app").exists())
        self.assertEqual((self.server / "resources/app/main.js").read_text(), "old-app")
        self.assertEqual(json.loads((self.server / ".bannerlordcoop-install.json").read_text())["updateSha256"],
                         self.installed_update_sha)
        # The folder that would not go could not be put back either, so the rollback copy stays.
        self.assertIn("could not be fully rolled back", output)
        self.assertEqual((self.kept_rollback() / "resources/app/main.js").read_text(), "old-app")

    def test_failed_restore_keeps_the_rollback_copy(self):
        self.old_install_with_manager()
        self.env["COOP_FAIL_COPY"] = "ffmpeg.dll"
        self.env["COOP_FAIL_RESTORE"] = SERVER_DLL
        output = self.run_installer(choice=2, success=False)
        self.assertIn("could not be fully rolled back", output)
        kept = self.kept_rollback()
        self.assertIn(str(kept), output)
        self.assertEqual((kept / SERVER_DLL).read_text(), "server-dllfirst")
        self.assertEqual(list(self.server.parent.glob(".bannerlordcoop-installer-*")), [])

    def test_renamed_server_fresh_install(self):
        for launchers in (("ServerTUI.exe",), RENAMED):
            with self.subTest(launchers=launchers):
                self.configure_server(launchers=launchers)
                self.run_installer(choice=2)
                self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serverfirst")
                self.assertFalse((self.server / "BannerlordCoopServer.exe").exists())
                if "ServerGUI.exe" in launchers:
                    self.assertEqual((self.server / "ServerGUI.exe").read_text(), "managerfirst")
                else:
                    self.assertFalse((self.server / "ServerGUI.exe").exists())
            if self.server.exists():
                shutil.rmtree(self.server)

    def test_server_update_without_server_tui_is_rejected(self):
        original = self.prepare_update()
        self.configure_server(revision="second", launchers=("ServerGUI.exe",))
        self.assertIn("is missing ServerTUI.exe or BannerlordCoopServer.exe", self.run_installer(choice=2, success=False))
        self.assert_original_files(original)

    def test_interrupted_update_keeps_the_rollback_copy(self):
        self.old_install_with_manager()
        self.env["COOP_INTERRUPT_COPY"] = "ffmpeg.dll"
        output = self.run_installer(choice=2, success=False)
        self.assertIn("stopped part way", output)
        kept = self.kept_rollback()
        self.assertIn(str(kept), output)
        self.assertEqual((kept / SERVER_DLL).read_text(), "server-dllfirst")
        self.assertEqual((kept / "resources/app/main.js").read_text(), "old-app")
        self.assertEqual(list(self.server.parent.glob(".bannerlordcoop-installer-*")), [])

    def test_release_from_before_the_rename_replaces_the_newer_exes(self):
        self.configure_server(launchers=RENAMED)
        self.run_installer(choice=2)
        self.configure_server(revision="second")
        self.run_installer(choice=2)
        self.assertEqual((self.server / "BannerlordCoopServer.exe").read_text(), "serversecond")
        self.assertFalse((self.server / "ServerTUI.exe").exists())
        self.assertFalse((self.server / "ServerGUI.exe").exists())

    def test_changed_or_unreadable_server_gui_keeps_the_old_exes(self):
        for fault in ("COOP_CORRUPT_COPY", "COOP_FAIL_SHA"):
            with self.subTest(fault=fault):
                self.old_install_with_manager()
                self.env[fault] = "ServerGUI.exe"
                try:
                    self.run_installer(choice=2)
                    self.assertEqual((self.server / "BannerlordCoopServerManager.exe").read_text(), "old-manager")
                    self.assertEqual((self.server / "BannerlordCoopServer.exe").read_text(), "serverfirst")
                finally:
                    self.env.pop(fault)
                    shutil.rmtree(self.server)

    def test_rollback_restores_a_module_symlink(self):
        self.old_install_with_manager()
        link = self.server / "ClientModules/CoodszImageExporter"
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to("/srv/dev/CoodszImageExporter")
        self.env["COOP_FAIL_COPY"] = "ffmpeg.dll"
        output = self.run_installer(choice=2, success=False)
        self.assertIn("rolled back", output)
        self.assertNotIn("could not be fully", output)
        self.assertTrue(link.is_symlink())
        self.assertEqual(os.readlink(link), "/srv/dev/CoodszImageExporter")

    def new_base_release(self, revision):
        release = self.configure_server(revision=revision, launchers=RENAMED)
        release["incremental"]["baseFingerprint"] = "c" * 64
        return release

    def test_new_base_keeps_custom_client_modules(self):
        self.configure_server(launchers=RENAMED)
        self.run_installer(choice=2)
        (self.server / CUSTOM_MODULE).parent.mkdir(parents=True)
        (self.server / CUSTOM_MODULE).write_text("my-mod")
        self.new_base_release("second")
        self.run_installer(choice=2)
        self.assertEqual((self.server / "ServerTUI.exe").read_text(), "serversecond")
        self.assertEqual((self.server / CUSTOM_MODULE).read_text(), "my-mod")
        self.assertEqual((self.server / "ClientModules/CoodszImageExporter/SubModule.xml").read_text(), "exportersecond")

    def test_incomplete_server_folder_stops_the_install_and_changes_neither_folder(self):
        incomplete = {
            "missing": {},
            "empty": {},
            "empty launcher and marker": {"ServerTUI.exe": "", ".bannerlordcoop-install.json": "{}"},
            "no engine": {"ServerTUI.exe": "server", ".bannerlordcoop-install.json": "{}"},
            "empty launcher beside a whole engine": {"ServerTUI.exe": "", **ENGINE_FILES},
        }
        for copy in ["BannerlordCoop Dedicated Server.previous", "BannerlordCoop Dedicated Server.replacing.123"]:
            for state, files in incomplete.items():
                with self.subTest(copy=copy, state=state):
                    kept = self.server.parent / copy
                    try:
                        (kept / "server-data/Game Saves").mkdir(parents=True)
                        (kept / "server-data/Game Saves/my-save.sav").write_text("my-save")
                        if state != "missing":
                            self.server.mkdir(parents=True)
                        for name, contents in files.items():
                            (self.server / name).parent.mkdir(parents=True, exist_ok=True)
                            (self.server / name).write_text(contents)
                        output = self.run_installer(choice=2, success=False)
                        self.assertIn("left your previous server at " + str(kept), output)
                        self.assertEqual((kept / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
                        self.assertEqual(self.server.exists(), state != "missing")
                        if state != "missing":
                            self.assertIn("holds no complete server", output)
                            left = sorted(str(path.relative_to(self.server)) for path in self.server.rglob("*") if path.is_file())
                            self.assertEqual(left, sorted(files))
                    finally:
                        shutil.rmtree(kept, ignore_errors=True)
                        shutil.rmtree(self.server, ignore_errors=True)

    def previous_install_with_saves(self, saves):
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        (previous / "server-data/Game Saves").mkdir(parents=True)
        for name, contents in saves.items():
            (previous / "server-data/Game Saves" / name).write_text(contents)
        return previous

    def recovered_saves(self):
        return {str(path.relative_to(path.parents[2])): path.read_text()
                for path in self.server.glob("server-data/recovered-*/Game Saves/*")}

    def test_whole_server_with_a_previous_install_installs_and_keeps_its_saves(self):
        # The control for the test above: a stop there must come from the check, not from a broken check.
        installed = self.installed_with_a_save()
        (self.server / "server-data/Game Saves/changed.sav").write_text("new-changed")
        self.previous_install_with_saves({"my-save.sav": "my-save", "old-save.sav": "old-save", "changed.sav": "old-changed"})
        output = self.run_installer(choice=2)
        self.assertIn("Kept 2 file(s)", output)
        self.assertIn("that are missing or different in the server folder", output)
        self.assertIn("Your current saves are not changed.", output)
        self.assertEqual((self.server.parent / "BannerlordCoop Dedicated Server.previous/.bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual((self.server / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
        self.assertEqual((self.server / "server-data/Game Saves/changed.sav").read_text(), "new-changed")
        # The saves the server lacks or holds with other bytes come along; the one it has byte for byte does not.
        self.assertEqual(sorted(self.recovered_saves().values()), ["old-changed", "old-save"])

    def test_server_that_only_looks_whole_keeps_the_only_save(self):
        # A non-empty launcher, every engine file and a bare marker pass the check; the save must survive anyway.
        self.configure_server(launchers=RENAMED)
        files = {"ServerTUI.exe": "server", ".bannerlordcoop-install.json": "{}", **ENGINE_FILES}
        for name, contents in files.items():
            (self.server / name).parent.mkdir(parents=True, exist_ok=True)
            (self.server / name).write_text(contents)
        self.previous_install_with_saves({"only-save.sav": "only-save"})
        output = self.run_installer(choice=2)
        self.assertIn("Kept 1 file(s)", output)
        self.assertEqual(list(self.recovered_saves().values()), ["only-save"])
        self.assertIn(str(next(self.server.glob("server-data/recovered-*"))), output)

    @unittest.skipIf(os.geteuid() == 0, "root ignores file permissions")
    def test_unreadable_save_stops_after_the_move_and_preserves_unique_saves(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({
            "my-save.sav": "my-save", "unlocked.sav": "unique", "z-locked.sav": "locked",
        })
        (previous / "server-data/Game Saves/z-locked.sav").chmod(0)
        output = self.run_installer(choice=2, success=False)
        self.assertTrue(previous.is_dir())
        self.assertFalse((previous / "server-data").exists())
        recovered, = self.server.glob("server-data/recovered-*")
        self.assertIn(f"The moved saves are in {recovered}.", output)
        self.assertNotIn(f"Check {previous}/server-data", output)
        locked = recovered / "Game Saves/z-locked.sav"
        locked.chmod(0o644)
        self.assertEqual(locked.read_text(), "locked")
        self.assertEqual((recovered / "Game Saves/unlocked.sav").read_text(), "unique")
        self.assertFalse((recovered / "Game Saves/my-save.sav").exists())
        self.assertEqual((self.server / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)
        self.run_installer(choice=2)
        self.assertEqual(sorted(self.recovered_saves().values()), ["locked", "unique"])

    def test_recovery_rejects_a_link_back_to_the_only_save_after_the_move(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        (previous / "server-data/Alias").mkdir()
        (previous / "server-data/Alias/only.sav").write_text("only via alias")
        (self.root / "sitecustomize.py").write_text("""
import os

rename = os.rename

def link_after_move(source, destination, *args, **kwargs):
    rename(source, destination, *args, **kwargs)
    if str(source).endswith(".previous/server-data"):
        os.symlink(os.path.join(destination, "Alias"), os.path.join(os.path.dirname(destination), "Alias"))

os.rename = link_after_move
""")
        self.env["PYTHONPATH"] = str(self.root)
        output = self.run_installer(choice=2, success=False)
        recovered, = self.server.glob("server-data/recovered-*")
        self.assertIn(f"The moved saves are in {recovered}.", output)
        self.assertIn("A linked path appeared", output)
        self.assertEqual((recovered / "Alias/only.sav").read_text(), "only via alias")
        self.assertEqual((recovered / "Game Saves/only.sav").read_text(), "only")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_a_hard_link_is_not_a_separate_live_save(self):
        self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        os.link(previous / "server-data/Game Saves/only.sav", self.server / "server-data/Game Saves/only.sav")

        self.run_installer(choice=2)

        self.assertEqual(list(self.recovered_saves().values()), ["only"])
        self.assertEqual((self.server / "server-data/Game Saves/only.sav").read_text(), "only")

    def test_cross_volume_save_move_stops_without_falling_back_to_copy(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        # Inject the native EXDEV failure at the rename boundary, without a privileged mount.
        (self.root / "sitecustomize.py").write_text("""\
import errno, os
rename = os.rename
def cross_volume(src, dst, *args, **kwargs):
    if str(src).endswith(".previous/server-data"):
        raise OSError(errno.EXDEV, os.strerror(errno.EXDEV), src, dst)
    return rename(src, dst, *args, **kwargs)
os.rename = cross_volume
""")
        self.env["PYTHONPATH"] = str(self.root)
        output = self.run_installer(choice=2, success=False)
        self.assertIn(f"Could not move the saves from the previous install at {previous}/server-data", output)
        self.assertIn("The previous install stays.", output)
        self.assertIn("Invalid cross-device link", output)
        self.assertNotIn("Traceback", output)
        self.assertEqual((previous / "server-data/Game Saves/only.sav").read_text(), "only")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual(list(self.server.glob("server-data/recovered-*")), [])

    def test_recovery_uses_a_new_folder_when_the_timestamp_is_taken(self):
        self.installed_with_a_save()
        occupied = self.server / "server-data/recovered-20261201-120000/Game Saves"
        occupied.mkdir(parents=True)
        (occupied / "only.sav").write_text("existing recovery")
        self.write_executable("date", """#!/bin/sh
if [ "$1" = +%Y%m%d-%H%M%S ]; then
    echo 20261201-120000
else
    exec /bin/date "$@"
fi
""")
        self.previous_install_with_saves({
            "only.sav": "older save", "my-save.sav": "my-save",
        })
        self.run_installer(choice=2)
        self.assertEqual((occupied / "only.sav").read_text(), "existing recovery")
        recovered = occupied.parent.with_suffix(".1") / "Game Saves"
        self.assertEqual((recovered / "only.sav").read_text(), "older save")
        self.assertFalse((recovered / "my-save.sav").exists())

    def test_duplicate_only_recovery_leaves_no_empty_recovery_folders(self):
        self.installed_with_a_save()
        self.previous_install_with_saves({"my-save.sav": "my-save"})
        self.run_installer(choice=2)
        self.assertEqual((self.server / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
        self.assertEqual(list(self.server.glob("server-data/recovered-*")), [])

    def previous_install_folder(self):
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        (previous / "server-data").mkdir(parents=True)
        return previous

    def tree_snapshot(self, root):
        # Every entry under root as it is, links read but never followed.
        if os.path.islink(root):
            return {".": ("link", os.readlink(root))}
        if not os.path.lexists(root):
            return None
        snapshot = {}
        for folder, dirs, files in os.walk(root):
            for name in dirs + files:
                path = Path(folder) / name
                relative = str(path.relative_to(root))
                if path.is_symlink():
                    snapshot[relative] = ("link", os.readlink(path))
                elif path.is_file():
                    snapshot[relative] = ("file", path.read_bytes())
                else:
                    snapshot[relative] = ("folder",)
        return snapshot

    def assert_linked_saves_stop(self, link):
        # The install stops before any download, with the server, .previous and every save exactly as they were.
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        before = (self.tree_snapshot(self.server), self.tree_snapshot(previous))
        output = self.run_installer(choice=2, success=False)
        self.assertIn("The updater won't change a server whose saves folder has linked folders or files, so your saves stay safe.", output)
        self.assertIn(str(link), output)
        self.assertFalse(any("/artifacts/" in url for url in self.requests), output)
        self.assertEqual((self.tree_snapshot(self.server), self.tree_snapshot(previous)), before)

    def test_link_in_the_server_saves_stops_before_anything_changes(self):
        self.installed_with_a_save()
        self.previous_install_with_saves({"old.sav": "old"})
        outside = self.root / "outside-profiles"
        outside.mkdir()
        (outside / "player.json").write_text("player")
        link = self.server / "server-data/Profiles"
        link.symlink_to(outside)
        self.assert_linked_saves_stop(link)

    def test_link_in_the_previous_install_stops_before_anything_changes(self):
        self.installed_with_a_save()
        previous = self.previous_install_folder()
        (previous / "real-saves").mkdir()
        (previous / "real-saves/linked.sav").write_text("linked")
        link = previous / "server-data/Game Saves"
        link.symlink_to(previous / "real-saves")
        self.assert_linked_saves_stop(link)

    def test_saves_folder_that_is_a_link_stops_before_anything_changes(self):
        self.installed_with_a_save()
        previous = self.previous_install_with_saves({"old.sav": "old"})
        for data, target in [(self.server / "server-data", self.root / "live-data"),
                             (previous / "server-data", self.root / "previous-data")]:
            with self.subTest(data=data):
                shutil.move(str(data), str(target))
                data.symlink_to(target)
                try:
                    self.assert_linked_saves_stop(data)
                finally:
                    data.unlink()
                    shutil.move(str(target), str(data))

    def test_dangling_link_in_the_previous_install_stops_before_anything_changes(self):
        # An absolute link to a folder that moved into .previous with the old install now leads nowhere.
        self.installed_with_a_save()
        previous = self.previous_install_folder()
        (previous / "CampaignArchive").mkdir()
        (previous / "CampaignArchive/only.sav").write_text("only")
        link = previous / "server-data/Campaign"
        link.symlink_to(self.server / "CampaignArchive")
        self.assert_linked_saves_stop(link)

    def test_previous_install_that_is_a_link_stops_before_anything_changes(self):
        self.installed_with_a_save()
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        previous.symlink_to(self.root / "gone")
        self.assert_linked_saves_stop(previous)

    def test_server_folder_that_links_to_its_previous_install_stops_before_anything_changes(self):
        # The publish would clear .previous, which is the server folder itself, and with it the rollback.
        self.installed_with_a_save()
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        self.server.rename(previous)
        self.server.symlink_to(previous)
        self.assert_linked_saves_stop(self.server)

    def test_data_recreated_during_staging_stops_before_clearing_the_previous_install(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        late = previous / "server-data/late.sav"
        self.env["COOP_STAGING_ADDS"] = str(late)

        output = self.run_installer(choice=2, success=False)

        self.assertIn(f"{previous}/server-data appeared", output)
        self.assertEqual(list(self.recovered_saves().values()), ["only"])
        self.assertEqual(late.read_text(), "added")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_previous_install_changed_during_staging_is_left_in_place(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        late = previous / "late.sav"
        self.env["COOP_STAGING_ADDS"] = str(late)

        output = self.run_installer(choice=2, success=False)

        self.assertIn(f"{previous} changed while the installer worked", output)
        self.assertEqual(late.read_text(), "added")
        self.assertEqual(list(self.recovered_saves().values()), ["only"])
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_live_link_added_during_staging_stops_before_the_swap(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        (previous / "backup.txt").write_text("previous server")
        late = self.server / "server-data/Late"
        self.env["COOP_STAGING_ADDS"] = str(late)
        self.env["COOP_STAGING_LINK_TO"] = str(self.root)

        output = self.run_installer(choice=2, success=False)

        self.assertIn("The updater won't change a server whose saves folder has linked folders", output)
        self.assertIn(str(late), output)
        self.assertEqual(os.readlink(late), str(self.root))
        self.assertEqual(list(self.recovered_saves().values()), ["only"])
        self.assertEqual((previous / "backup.txt").read_text(), "previous server")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_previous_install_recreated_after_clear_is_left_in_place(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        self.env["COOP_RECREATE_AFTER_CLEAR"] = str(previous)
        self.assertIn("the previous install appeared", self.run_installer(choice=2, success=False))
        self.assertEqual(list(previous.iterdir()), [])
        self.assertEqual(list(self.recovered_saves().values()), ["only"])
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_previous_install_server_data_that_is_a_file_keeps_the_previous_install(self):
        installed = self.installed_with_a_save()
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        previous.mkdir()
        (previous / "server-data").write_text("not a folder")
        self.assertIn("server-data is not a folder", self.run_installer(choice=2, success=False))
        self.assertEqual((previous / "server-data").read_text(), "not a folder")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_link_made_during_the_download_stops_before_the_previous_install_is_cleared(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        late = previous / "server-data/Late"
        self.env.update({"COOP_LINK_ON": "/server-base.7z", "COOP_LINK_PATH": str(late), "COOP_LINK_TARGET": str(self.root)})
        output = self.run_installer(choice=2, success=False)
        self.assertIn("The updater won't change a server whose saves folder has linked folders", output)
        self.assertIn(str(late), output)
        self.assertEqual((previous / "server-data/Game Saves/only.sav").read_text(), "only")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual(list(self.server.glob("server-data/recovered-*")), [])
        self.assertEqual(list(self.server.parent.glob("*.replacing.*")), [])

    @unittest.skipIf(os.geteuid() == 0, "root ignores file permissions")
    def test_previous_install_that_cannot_be_searched_stops(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        previous.chmod(0o600)
        self.addCleanup(previous.chmod, 0o755)
        self.assertIn("for linked folders. The install stopped before replacing the server or clearing the previous install.",
                      self.run_installer(choice=2, success=False))
        previous.chmod(0o755)
        self.assertEqual((previous / "server-data/Game Saves/only.sav").read_text(), "only")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    @unittest.skipIf(os.geteuid() == 0, "root ignores file permissions")
    def test_unreadable_saves_folder_keeps_the_previous_install(self):
        installed = self.installed_with_a_save()
        previous = self.previous_install_with_saves({})
        locked = previous / "server-data/Game Saves/Locked"
        locked.mkdir()
        (locked / "hidden.sav").write_text("hidden")
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o755)
        self.assertIn("for linked folders. The install stopped before replacing the server or clearing the previous install.",
                      self.run_installer(choice=2, success=False))
        locked.chmod(0o755)
        self.assertEqual((locked / "hidden.sav").read_text(), "hidden")
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)

    def test_same_base_update_beside_a_previous_install_leaves_it(self):
        self.prepare_update()
        previous = self.previous_install_with_saves({"old-save.sav": "old-save"})
        self.run_installer(choice=2)
        self.assertEqual((self.server / SERVER_DLL).read_text(), "server-dllsecond")
        self.assertEqual((previous / "server-data/Game Saves/old-save.sav").read_text(), "old-save")
        self.assertEqual(self.recovered_saves(), {})

    def installed_with_a_save(self):
        self.seed_installed_server(launchers=RENAMED)
        (self.server / "server-data/Game Saves/my-save.sav").write_text("my-save")
        installed = (self.server / ".bannerlordcoop-install.json").read_text()
        self.new_base_release("second")
        return installed

    def assert_failed_publish_preserves_previous(self, installed, output):
        previous = self.server.with_suffix(".previous")
        self.assertIn("Your previous install is kept at " + str(previous), output)
        self.assertEqual((previous / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual((previous / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
        self.assertFalse((self.server / "complete-stage").exists())

    def test_failed_publish_with_nothing_left_puts_the_old_install_back(self):
        installed = self.installed_with_a_save()
        self.env["COOP_FAIL_MV_CLEAN"] = "/complete-stage"
        self.assertIn("Could not publish to", self.run_installer(choice=2, success=False))
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual((self.server / "server-data/Game Saves/my-save.sav").read_text(), "my-save")
        self.assertEqual(list(self.server.parent.glob("*.replacing.*")), [])

    def test_failed_publish_preserves_both_folders(self):
        installed = self.installed_with_a_save()
        self.env["COOP_FAIL_MV"] = "/complete-stage"
        output = self.run_installer(choice=2, success=False)
        self.assert_failed_publish_preserves_previous(installed, output)
        self.assertEqual((self.server / "partial").read_text(), "partial")

    def test_folder_that_appears_mid_publish_preserves_both_folders(self):
        installed = self.installed_with_a_save()
        self.env["COOP_MV_RACE"] = "/complete-stage"
        output = self.run_installer(choice=2, success=False)
        self.assert_failed_publish_preserves_previous(installed, output)
        self.assertEqual(list(self.server.iterdir()), [])

    def test_empty_folder_that_appears_mid_rollback_preserves_both_folders(self):
        installed = self.installed_with_a_save()
        self.env["COOP_FAIL_MV_CLEAN"] = "/complete-stage"
        self.env["COOP_MV_RACE"] = ".previous"

        output = self.run_installer(choice=2, success=False)

        self.assertIn("the old install could not be moved back", output)
        self.assertIn("It is kept at " + str(self.server.with_suffix(".previous")), output)
        self.assertEqual(list(self.server.iterdir()), [])
        previous = self.server.with_suffix(".previous")
        self.assertEqual((previous / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual((previous / "server-data/Game Saves/my-save.sav").read_text(), "my-save")

    def test_server_work_folder_never_falls_back_to_tmp(self):
        self.configure_server(launchers=RENAMED)
        self.env["COOP_FAIL_MKTEMP"] = "/.bannerlordcoop-installer-"
        self.assertIn("Could not create a work folder in " + str(self.server.parent), self.run_installer(choice=2, success=False))
        self.assertEqual(list(self.root.glob("bannerlordcoop-installer-*")), [])
        self.assertFalse(self.server.exists())

    def test_lock_failure_that_is_not_another_installer(self):
        self.configure_server(launchers=RENAMED)
        lock = self.server.parent / ".BannerlordCoop Dedicated Server.installer-lock"
        lock.mkdir(parents=True)
        output = self.run_installer(choice=2, success=False)
        self.assertIn("Could not create the installer lock", output)
        self.assertNotIn("Another installer", output)

    def test_held_lock_stops_the_install(self):
        self.configure_server(launchers=RENAMED)
        lock = self.server.parent / ".BannerlordCoop Dedicated Server.installer-lock"
        lock.parent.mkdir(parents=True)
        for mode in (fcntl.LOCK_SH, fcntl.LOCK_EX):
            with self.subTest(mode=mode), lock.open("wb") as held:
                fcntl.flock(held, mode)
                self.assertIn("Another installer is already changing", self.run_installer(choice=2, success=False))
                self.assertFalse(self.server.exists())
                self.assertFalse(any("/artifacts/" in url for url in self.requests))
        self.env["COOP_EXPECT_HELD_LOCK"] = str(lock)
        self.run_installer(choice=2)

    def test_server_path_with_trailing_dot_uses_the_same_lock(self):
        self.installed_with_a_save()
        lock = self.server.parent / f".{self.server.name}.installer-lock"
        with lock.open("wb") as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            output = self.run_installer(choice=2, success=False, answers=f"n\n{self.server}/.\ny\ny\n")
        self.assertIn(f"Another installer is already changing {self.server}.", output)
        self.assertFalse(any("/artifacts/" in url for url in self.requests))

    def test_linked_server_path_with_trailing_dot_is_rejected(self):
        self.installed_with_a_save()
        previous = self.server.with_suffix(".previous")
        self.server.rename(previous)
        self.server.symlink_to(previous)

        output = self.run_installer(choice=2, success=False, answers=f"n\n{self.server}/.\ny\ny\n")

        self.assertIn("The updater won't change a server whose saves folder has linked folders", output)
        self.assertIn(f"Linked: {self.server}", output)
        self.assertTrue(self.server.is_symlink())
        self.assertEqual((previous / "server-data/Game Saves/my-save.sav").read_text(), "my-save")

    def test_lock_without_flock_excludes_old_mkdir_installers_in_both_orders(self):
        self.configure_server(launchers=RENAMED)
        # Resolve the tools the installer uses without adding flock to this PATH.
        tools = self.root / "without-flock"
        tools.mkdir()
        for name in ("bash", "cat", "cp", "cut", "date", "df", "dirname", "find", "ls",
                     "mkdir", "mktemp", "mv", "python3", "rm", "rmdir", "sed", "sha256sum",
                     "stat", "tail", "tr", "basename", "awk", "du", "wc", "7zz", "7z", "bsdtar"):
            tool = shutil.which(name)
            if tool:
                (tools / name).symlink_to(tool)
        self.env["PATH"] = os.pathsep.join(map(str, (self.bin, tools)))
        self.assertIsNone(shutil.which("flock", path=self.env["PATH"]))
        lock = self.server.parent / f".{self.server.name}.installer-lock"
        legacy = Path(str(lock) + ".d")
        legacy.mkdir(parents=True)

        output = self.run_installer(choice=2, success=False)

        self.assertIn(f"Another installer is already changing {self.server}.", output)
        self.assertTrue(legacy.is_dir())
        self.assertFalse(any("/artifacts/" in url for url in self.requests))
        legacy.rmdir()

        self.env["COOP_EXPECT_HELD_LOCK"] = str(lock)
        self.env["COOP_EXPECT_HELD_LEGACY_LOCK"] = str(legacy)
        self.run_installer(choice=2)
        self.assertFalse(legacy.exists())

    def test_previous_install_that_cannot_be_cleared_stops_before_the_install_moves(self):
        self.configure_server(launchers=RENAMED)
        self.run_installer(choice=2)
        previous = self.server.parent / "BannerlordCoop Dedicated Server.previous"
        previous.mkdir()
        installed = (self.server / ".bannerlordcoop-install.json").read_text()
        self.new_base_release("second")
        self.env["COOP_FAIL_RM"] = "/BannerlordCoop Dedicated Server.previous"
        self.assertIn("Could not clear the previous install", self.run_installer(choice=2, success=False))
        self.assertEqual((self.server / ".bannerlordcoop-install.json").read_text(), installed)
        self.assertEqual(list(self.server.parent.glob("*.replacing.*")), [])

    def test_server_started_during_base_download_stops_before_recovery(self):
        self.installed_with_a_save()
        previous = self.previous_install_with_saves({"only.sav": "only"})
        before = self.tree_snapshot(self.server), self.tree_snapshot(previous)
        self.env["COOP_SERVER_STARTS_ON"] = "/server-base.7z"
        self.assertIn("dedicated server or its manager is running", self.run_installer(choice=2, success=False))
        self.assertEqual((self.tree_snapshot(self.server), self.tree_snapshot(previous)), before)

    def test_server_started_during_the_download_stops_the_update(self):
        original = self.prepare_update()
        self.env["COOP_SERVER_STARTS_ON"] = "/server-update.7z"
        self.assertIn("dedicated server or its manager is running", self.run_installer(choice=2, success=False))
        self.assert_original_files(original)

    def test_missing_process_root_stops_the_install(self):
        self.env["BANNERLORDCOOP_INSTALLER_PROC_ROOT"] = str(self.root / "missing")
        self.assertIn("Could not check whether the dedicated server is running", self.run_installer(choice=2, success=False))

    @unittest.skipIf(os.geteuid() == 0, "root ignores file permissions")
    def test_unreadable_process_root_stops_the_install(self):
        unreadable = self.root / "unreadable"
        unreadable.mkdir(mode=0)
        self.addCleanup(unreadable.chmod, 0o755)
        self.env["BANNERLORDCOOP_INSTALLER_PROC_ROOT"] = str(unreadable)
        self.assertIn("Could not check whether the dedicated server is running", self.run_installer(choice=2, success=False))

    def test_fixture_process_root_does_not_hide_real_server_processes(self):
        server = subprocess.Popen(["bash", "-c", "exec -a /srv/coop/ServerTUI.exe /bin/sleep 30"])
        self.addCleanup(server.wait)
        self.addCleanup(server.kill)
        self.assertIn("dedicated server or its manager is running", self.run_installer(choice=2, success=False))

    def test_fifo_in_the_process_folder_does_not_block_the_scan(self):
        (self.proc / "77").mkdir()
        os.mkfifo(self.proc / "77/cmdline")
        self.run_installer(choice=2)

    def set_process(self, *commands):
        shutil.rmtree(self.proc)
        for pid, arguments in enumerate(commands, start=4001):
            process = self.proc / str(pid)
            process.mkdir(parents=True)
            (process / "cmdline").write_bytes(b"".join(arg.encode() + b"\0" for arg in arguments))

    def test_running_server_or_manager_blocks_the_install(self):
        for arguments in [
            ["Z:\\home\\coop\\ServerTUI.exe"],
            ["C:\\coop\\BannerlordCoopServer.exe", "--port", "7001"],
            ["/usr/bin/wine64", "/srv/coop/ServerGUI.exe"],
            ["wine", "start", "/unix", "/srv/coop/BannerlordCoopServerManager.exe"],
            ["python3", "/steam/compat/Proton/proton", "waitforexitandrun", "/srv/coop/servertui.exe"],
            ["/srv/coop/ServerGUI.exe", "--type=renderer"],
            ["wine", "start", "/wait", "/unix", "/srv/coop/ServerGUI.exe"],
            ["wine", "start", "/d", "/srv/coop", "ServerTUI.exe"],
            ["wine", "start", "/ServerTUI.exe"],
        ]:
            with self.subTest(arguments=arguments):
                self.set_process(arguments)
                self.assertIn("dedicated server or its manager is running", self.run_installer(choice=2, success=False))
                self.assertFalse(self.server.exists())

    def test_other_processes_do_not_block_the_install(self):
        # Only the exe a process runs counts, by its whole file name.
        self.set_process(
            ["/srv/Backup ServerTUI.exe"],
            ["Z:\\srv\\ServerTUI.exe Tools\\Other.exe"],
            ["Z:\\home\\coop\\OtherServerTUI.exe"],
            ["/srv/ServerTUI.exe.bak"],
            ["nano", "/srv/coop/ServerTUI.exe"],
            ["/usr/bin/wine64", "/srv/MyBannerlordCoopServer.exe", "/srv/ServerTUI.exe"],
            ["wine64", "--log=/srv/coop/ServerGUI.exe", "/srv/Other.exe"],
        )
        self.run_installer(choice=2)

    def test_modern_7zz_extractor(self):
        extractor = shutil.which("7zz") or shutil.which("7z")
        (self.bin / "7zz").symlink_to(extractor)
        self.write_executable("7z", "#!/bin/sh\nexit 1\n")
        self.legacy_client()
        self.run_installer()


if __name__ == "__main__":
    unittest.main(verbosity=2)
