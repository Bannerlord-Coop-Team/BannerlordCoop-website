/** Where BannerlordCoop.Installer's release workflow uploads the newest signed installer. */
const INSTALLER_URL = "https://pub-c80efa34191141fd803f8508e025f726.r2.dev/installer/BannerlordCoopInstaller.exe";

/** `GET /download/installer`: 302 to the Windows installer. */
export function GET() {
    return new Response(null, { status: 302, headers: { location: INSTALLER_URL, "cache-control": "no-store" } });
}
