"""Run the saved payload in a terminal against the CI-only loopback Worker."""
from pathlib import Path
from test_install_linux import LinuxInstallerTests, COOP_DLL, ROOT

case = LinuxInstallerTests()
try:
    case.setUp()
    (case.bin / "curl").unlink()
    (case.bin / "sleep").unlink()
    case.write_executable("xdg-open", '#!/bin/sh\nexec curl -fsS "$1"\n')
    # Use the user port on loopback. Only this subprocess trusts the disposable certificate.
    (case.home / ".curlrc").write_text('connect-to = "nightly.bannerlordcoop.com:443::8443"\n')
    case.env["CURL_CA_BUNDLE"] = str(ROOT / ".saved-v1/cert.pem")
    Path(".saved-v1/fixture").write_text(str(case.root))
    case.run_installer()
    assert (case.modules / COOP_DLL).read_text() == "new-client"
finally:
    case.doCleanups()
