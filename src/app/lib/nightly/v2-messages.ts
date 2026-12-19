import { GENERIC_ERROR_MESSAGE, INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE } from "./messages";

/** Every v2 step an Edge Function error can surface in. */
export type NightlyV2Context = "approve" | "claim" | "decline" | "sponsor";

export const INVALID_INSTALLER_CODE_MESSAGE = "That installer code is invalid.";
export const FUNDING_REQUIRED_MESSAGE = "Sharing nightly access needs a Patreon, Boosty or Afdian membership linked to your account.";

// Codes any v2 route can return (V2_CONTRACT.md): a rejected sign-in and an outage of every funding check.
const COMMON_MESSAGES: Readonly<Record<string, string>> = {
    unauthorized: "Your website sign-in could not be verified. Sign in again, then retry.",
    entitlement_unavailable: "Your memberships could not be checked right now. Try again in a few minutes.",
};

const CONTEXT_MESSAGES: Record<NightlyV2Context, Readonly<Record<string, string>>> = {
    approve: { invalid_code: INVALID_INSTALLER_CODE_MESSAGE, expired: "That installer code has expired." },
    claim: {
        invalid_sponsor_code: "That sponsor code is not valid.",
        expired: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE,
        seats_full: "That sponsor has no open seats left.",
    },
    decline: { expired: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE },
    sponsor: { funding_required: FUNDING_REQUIRED_MESSAGE },
};

/** Maps a v2 Edge Function error code to user-facing copy; unknown codes get the generic nightly message. */
export function nightlyV2ErrorMessage(context: NightlyV2Context, code: string): string {
    return own(CONTEXT_MESSAGES[context], code) ?? own(COMMON_MESSAGES, code) ?? GENERIC_ERROR_MESSAGE;
}

/** Reads an own property only, so codes like `constructor` never resolve to prototype members. */
function own(table: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(table, key) ? table[key] : undefined;
}
