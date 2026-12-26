import {
    MAXIMUM_SPONSOR_CODE_LENGTH,
    normalizeSponsorCode,
} from "../../../../supabase/functions/_shared/nightly/formats";
import type { NightlyClient, PendingClaim } from "./client";
import {
    GENERIC_ERROR_MESSAGE,
    INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE,
    nightlyErrorMessage,
} from "./messages";
import { SPONSORED_APPROVED_PATH } from "./query-flags";
import { clearedClaimCookie, redirectPlan, type RedirectPlan } from "./redirect-plan";

/** Form state of the sponsor-code claim form. */
export type ClaimFormState = { error: string | null };
/** Form state of the create-code form; the code is shown once. */
export type CreateCodeState = { code: string | null; error: string | null };
/** Form state of a remove-seat form. */
export type RemoveSeatState = { error: string | null };

/** A server action's redirect: set the plan's cookies, then send the browser to its location. */
export type ActionRedirect = { redirect: RedirectPlan };
/** What a server action carries out: re-render its form with a state, or follow a redirect plan. */
export type ActionResult<State> = { state: State } | ActionRedirect;

/** What the claim action read from Next before deciding: the origin verdict and the decoded claim cookie. */
export type ClaimActionRequest = { sameOrigin: boolean; claim: PendingClaim | null };

/** `POST /nightly/claim`: claims a seat for the cookie's device with a friend's code, clearing the claim cookie on success. */
export async function claimActionResult(
    client: NightlyClient,
    request: ClaimActionRequest,
    sponsorCode: unknown,
): Promise<ActionResult<ClaimFormState>> {
    if (!request.sameOrigin) return { state: { error: GENERIC_ERROR_MESSAGE } };
    if (request.claim === null) return { state: { error: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE } };
    const code = usableSponsorCode(sponsorCode);
    if (code === null) return { state: { error: nightlyErrorMessage("claim", "invalid_sponsor_code") } };
    const result = await client.claimSponsorship(request.claim.deviceId, code);
    if (!result.ok) return { state: { error: nightlyErrorMessage("claim", result.code) } };
    return { redirect: redirectPlan(SPONSORED_APPROVED_PATH, clearedClaimCookie()) };
}

/** Normalizes a submitted sponsor code with the Edge Function's bounds; null when it is missing, blank or too long. */
function usableSponsorCode(value: unknown): string | null {
    if (typeof value !== "string" || value.length > MAXIMUM_SPONSOR_CODE_LENGTH) return null;
    const code = normalizeSponsorCode(value);
    if (code.length === 0) return null;
    return code;
}
