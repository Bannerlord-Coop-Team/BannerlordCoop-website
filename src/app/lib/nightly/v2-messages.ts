import { GENERIC_ERROR_MESSAGE } from "./messages";

// Afdian counts only through its supporter role on Discord.
const LINKABLE_MEMBERSHIP = "a Patreon or Boosty membership";
/** What gives an account nightly access. */
export const FUNDING_SOURCES_TEXT = `${LINKABLE_MEMBERSHIP} or a Discord supporter role (Afdian supporters included)`;
/** What an account without a funding source does about it; the caller adds the next step. */
export const LINK_FUNDING_TEXT = `Link ${LINKABLE_MEMBERSHIP}, or the Discord account that has your supporter role (Afdian supporters included), on your account page`;
export const FUNDING_REQUIRED_MESSAGE = `Sharing nightly access needs ${FUNDING_SOURCES_TEXT} linked to your account.`;
export const INVALID_INSTALLER_CODE_MESSAGE = "That installer code is invalid.";

const MESSAGES: Readonly<Record<string, string>> = {
    invalid_code: INVALID_INSTALLER_CODE_MESSAGE,
    expired: "That installer code has expired.",
    invalid_sponsor_code: "That sponsor code is not valid.",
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
