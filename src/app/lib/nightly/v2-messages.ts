import { GENERIC_ERROR_MESSAGE } from "./messages";

// Afdian counts only through its supporter role on Discord.
const FUNDING_SOURCES_TEXT = "a Patreon or Boosty membership or a Discord supporter role (Afdian supporters included)";
/** What an account without a funding source does about it; the caller adds the next step. */
export const LINK_FUNDING_TEXT = "Link Patreon or Boosty, or Discord if you have a supporter role there";
export const FUNDING_REQUIRED_MESSAGE = `Sharing nightly access needs ${FUNDING_SOURCES_TEXT} linked to your account.`;
export const INVALID_INSTALLER_CODE_MESSAGE = "That installer code is invalid.";

const MESSAGES: Readonly<Record<string, string>> = {
    invalid_code: INVALID_INSTALLER_CODE_MESSAGE,
    expired: "That installer code has expired.",
    invalid_sponsor_code: "That sponsor code is not valid.",
    reservation_changed: "This reservation has changed. Reload the portal to see the current seats.",
    seats_full: "That sponsor has no open seats left.",
    already_sponsored: "This account already has a sponsor with an active membership.",
    funding_required: FUNDING_REQUIRED_MESSAGE,
    authorization_expired: "Your website sign-in could not be verified. Sign in again, then retry.",
    entitlement_unavailable: "Your memberships could not be checked right now. Try again in a few minutes.",
};

/** Maps a v2 error code to user-facing copy; unknown codes get the generic nightly message. */
export function nightlyV2ErrorMessage(code: string): string {
    return MESSAGES[code] ?? GENERIC_ERROR_MESSAGE;
}
