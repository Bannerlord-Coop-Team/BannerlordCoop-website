import { getLoginRedirect } from "../auth/redirect";
import {
    isAccountId,
    isDeviceId,
    normalizeUserCode,
    USER_CODE_PATTERN,
} from "../../../../supabase/functions/_shared/nightly/formats";
import type { ActionResult, ClaimFormState, CreateCodeState, RemoveSeatState } from "./action-result";
import { usableSponsorCode } from "./formats";
import { GENERIC_ERROR_MESSAGE, INVALID_INSTALLER_CODE_MESSAGE } from "./messages";
import { SPONSORED_APPROVED_PATH, type PageSearchParams } from "./query-flags";
import { redirectPlan } from "./redirect-plan";
import type { NightlyV2Client, V2PortalData } from "./v2-client";
import { nightlyV2ErrorMessage } from "./v2-messages";

// Decisions behind the /nightly/v2 pages and actions; Next.js wiring stays in the pages, so these run in plain tests.

export const V2_ACTIVATE_PATH = "/nightly/v2/activate";
export const V2_SPONSOR_PATH = "/nightly/v2/sponsor";
export const V2_DECLINED_PATH = "/nightly/v2/declined";

/** What `GET /nightly/v2/activate?code=` renders: a bad code, a trip through sign-in, or the approval prompt. */
export type V2ActivatePageView =
    | { kind: "invalid"; message: string }
    | { kind: "sign-in"; location: string }
    | { kind: "confirm"; userCode: string };

/** Form state of the approval panel: the prompt (with any error), or the sponsor step after `needs-sponsor`. */
export type V2ActivateState =
    | { kind: "confirm"; error: string | null }
    | { kind: "needs-sponsor"; deviceId: string; previousSponsorRevoked: boolean };
/** Form state of the "I don't have a sponsor" action. */
export type V2DeclineState = { error: string | null };

/** What `GET /nightly/v2/sponsor` renders for a signed-in account. */
export type V2PortalView =
    | { kind: "seats"; data: V2PortalData }
    | { kind: "funding-required" }
    | { kind: "error"; message: string };

/** What a v2 action read before deciding: the origin verdict and the signed-in account's client (null when signed out). */
export type V2ActionRequest = { sameOrigin: boolean; client: NightlyV2Client | null };

/** Picks the activate page's view; a valid code is normalized before it is carried through sign-in. */
export function activatePageView(params: PageSearchParams, signedIn: boolean): V2ActivatePageView {
    const userCode = usableUserCode(params.code);
    if (userCode === null) return { kind: "invalid", message: INVALID_INSTALLER_CODE_MESSAGE };
    if (!signedIn) return { kind: "sign-in", location: getLoginRedirect(V2_ACTIVATE_PATH, { code: userCode }) };
    return { kind: "confirm", userCode };
}

/** Where a signed-out visitor of the sponsor portal signs in first. */
export function sponsorSignInPath(): string {
    return getLoginRedirect(V2_SPONSOR_PATH, {});
}

/** Approves the installer code as the signed-in account; funded or sponsored accounts land on the approved page. */
export async function approveActionResult(request: V2ActionRequest, submittedCode: unknown): Promise<ActionResult<V2ActivateState>> {
    if (!request.sameOrigin) return { state: { kind: "confirm", error: GENERIC_ERROR_MESSAGE } };
    const userCode = usableUserCode(submittedCode);
    if (userCode === null) return { state: { kind: "confirm", error: INVALID_INSTALLER_CODE_MESSAGE } };
    if (request.client === null) return { redirect: redirectPlan(getLoginRedirect(V2_ACTIVATE_PATH, { code: userCode })) };
    const result = await request.client.approveDevice(userCode);
    if (!result.ok) return { state: { kind: "confirm", error: nightlyV2ErrorMessage("approve", result.code) } };
    const outcome = result.value;
    if (outcome.outcome === "approved") return { redirect: redirectPlan("/nightly/approved") };
    if (outcome.outcome === "sponsored-approved") return { redirect: redirectPlan(SPONSORED_APPROVED_PATH) };
    return { state: { kind: "needs-sponsor", deviceId: outcome.deviceId, previousSponsorRevoked: outcome.previousSponsorRevoked } };
}

/** Claims a sponsor seat for the pending device with a friend's code. */
export async function claimV2ActionResult(
    request: V2ActionRequest,
    deviceId: unknown,
    submittedCode: unknown,
): Promise<ActionResult<ClaimFormState>> {
    if (!request.sameOrigin || !isDeviceId(deviceId)) return { state: { error: GENERIC_ERROR_MESSAGE } };
    if (request.client === null) return { state: { error: nightlyV2ErrorMessage("claim", "authorization_expired") } };
    const sponsorCode = usableSponsorCode(submittedCode);
    if (sponsorCode === null) return { state: { error: nightlyV2ErrorMessage("claim", "invalid_sponsor_code") } };
    const result = await request.client.claimSponsorship(deviceId, sponsorCode);
    if (!result.ok) return { state: { error: nightlyV2ErrorMessage("claim", result.code) } };
    return { redirect: redirectPlan(SPONSORED_APPROVED_PATH) };
}

/** Declines the pending device for an account without a sponsor, so the installer stops with `funding_required`. */
export async function declineActionResult(request: V2ActionRequest, deviceId: unknown): Promise<ActionResult<V2DeclineState>> {
    if (!request.sameOrigin || !isDeviceId(deviceId)) return { state: { error: GENERIC_ERROR_MESSAGE } };
    if (request.client === null) return { state: { error: nightlyV2ErrorMessage("decline", "authorization_expired") } };
    const result = await request.client.declineDevice(deviceId);
    if (!result.ok) return { state: { error: nightlyV2ErrorMessage("decline", result.code) } };
    return { redirect: redirectPlan(V2_DECLINED_PATH) };
}

/** Maps the `/v2/sponsor/portal` reply to the view the sponsor page renders. */
export async function loadV2PortalView(client: NightlyV2Client): Promise<V2PortalView> {
    const result = await client.sponsorPortal();
    if (result.ok) return { kind: "seats", data: result.value };
    if (result.code === "funding_required") return { kind: "funding-required" };
    return { kind: "error", message: nightlyV2ErrorMessage("sponsor", result.code) };
}

/** Rotates the signed-in sponsor's code and returns it once. */
export async function createV2CodeActionResult(request: V2ActionRequest): Promise<ActionResult<CreateCodeState>> {
    if (!request.sameOrigin) return { state: { code: null, error: GENERIC_ERROR_MESSAGE } };
    if (request.client === null) return { redirect: redirectPlan(sponsorSignInPath()) };
    const result = await request.client.createSponsorCode();
    if (!result.ok) return { state: { code: null, error: nightlyV2ErrorMessage("sponsor", result.code) } };
    return { state: { code: result.value, error: null } };
}

/** Removes one sponsored account, then reloads the portal. */
export async function removeV2SeatActionResult(request: V2ActionRequest, accountId: unknown): Promise<ActionResult<RemoveSeatState>> {
    if (!request.sameOrigin || !isAccountId(accountId)) return { state: { error: GENERIC_ERROR_MESSAGE } };
    if (request.client === null) return { redirect: redirectPlan(sponsorSignInPath()) };
    const result = await request.client.removeSeat(accountId);
    if (!result.ok) return { state: { error: nightlyV2ErrorMessage("sponsor", result.code) } };
    return { redirect: redirectPlan(V2_SPONSOR_PATH) };
}

/** Normalizes a query or form installer code; null unless it is a single value in the contract's format. */
function usableUserCode(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const userCode = normalizeUserCode(value);
    return USER_CODE_PATTERN.test(userCode) ? userCode : null;
}
