/** Canonical nightly gateway host (contract §1/§6); the Linux installer and R2 downloads live there, not on the website. */
export const NIGHTLY_GATEWAY_ORIGIN = "https://nightly.bannerlordcoop.com";
/** Same-origin route to the newest signed Windows installer, for public and nightly builds. */
export const WINDOWS_INSTALLER_URL = "/download/installer";
export const LINUX_INSTALLER_URL = `${NIGHTLY_GATEWAY_ORIGIN}/install.sh`;
/** Saved filename for the Linux download; it matches the gateway's Content-Disposition header. */
export const LINUX_INSTALLER_FILENAME = "BannerlordCoop-Nightly-Installer.sh";
export const NIGHTLY_INSTALLER_GUIDE_URL = "https://discord.com/channels/709516043332354119/1058155634702434355/1539466223916421201";
export const DISCORD_INVITE_URL = "https://discord.gg/bannerlordcoop";
