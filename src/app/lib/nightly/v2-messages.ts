import {
    EXPIRED_INSTALLER_CODE_MESSAGE,
    GENERIC_ERROR_MESSAGE,
    INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE,
    INVALID_INSTALLER_CODE_MESSAGE,
    INVALID_SPONSOR_CODE_MESSAGE,
    own,
} from "./messages";

/** Every v2 step an Edge Function error can surface in. */
export type NightlyV2Context = "approve" | "claim" | "decline" | "sponsor";

// The one place v2 copy names its funding sources; Afdian counts only through the supporter role on Discord.
const LINKABLE_MEMBERSHIP = "a Patreon or Boosty membership";
/** What gives an account nightly access. */
export const FUNDING_SOURCES_TEXT = `${LINKABLE_MEMBERSHIP} or a Discord supporter role (Afdian supporters included)`;
/** What an account without a funding source does about it; the caller adds the next step. */
export const LINK_FUNDING_TEXT = `Link ${LINKABLE_MEMBERSHIP}, or the Discord account that has your supporter role (Afdian supporters included), on your account page`;
export const FUNDING_REQUIRED_MESSAGE = `Sharing nightly access needs ${FUNDING_SOURCES_TEXT} linked to your account.`;

// Codes any v2 route can return (V2_CONTRACT.md): a rejected sign-in and an outage of every funding check.
const COMMON_MESSAGES: Readonly<Record<string, string>> = {
    authorization_expired: "Your website sign-in could not be verified. Sign in again, then retry.",
    entitlement_unavailable: "Your memberships could not be checked right now. Try again in a few minutes.",
};

const CONTEXT_MESSAGES: Record<NightlyV2Context, Readonly<Record<string, string>>> = {
    approve: { invalid_code: INVALID_INSTALLER_CODE_MESSAGE, expired: EXPIRED_INSTALLER_CODE_MESSAGE },
    claim: {
        invalid_sponsor_code: INVALID_SPONSOR_CODE_MESSAGE,
        expired: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE,
        seats_full: "That sponsor has no open seats left.",
        already_sponsored: "This account already has a sponsor with an active membership.",
    },
    decline: { expired: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE },
    sponsor: { funding_required: FUNDING_REQUIRED_MESSAGE },
};

/** Maps a v2 Edge Function error code to user-facing copy; unknown codes get the generic nightly message. */
export function nightlyV2ErrorMessage(context: NightlyV2Context, code: string): string {
    return own(CONTEXT_MESSAGES[context], code) ?? own(COMMON_MESSAGES, code) ?? GENERIC_ERROR_MESSAGE;
}
