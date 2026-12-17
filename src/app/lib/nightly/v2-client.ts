import { createFunctionCall, isRecord, type NightlyFetch, type NightlyResult } from "./client";
import type { NightlyConfig } from "./config";
import type { NightlyLogger } from "./diagnostics";
import { isValidUsername } from "./formats";

// The website side of nightly access v2 (nightly-gateway/V2_CONTRACT.md "Website routes").

/** `/v2/device/approve` outcomes; `needs-sponsor` carries the device the sponsor-code claim or decline names. */
export type V2ApproveOutcome =
    | { outcome: "approved" }
    | { outcome: "sponsored-approved" }
    | { outcome: "needs-sponsor"; deviceId: string; previousSponsorRevoked: boolean };

/** One sponsored website account; the label is its display name, or null when it has none. */
export type V2Seat = { accountId: string; label: string | null; createdAt: Date | null };
/** The sponsor portal: the accounts this sponsor funds and how many it may fund. */
export type V2PortalData = { seats: V2Seat[]; seatLimit: number };

/** The v2 routes, each called as the signed-in website account the client was built for. */
export type NightlyV2Client = {
    approveDevice(userCode: string): Promise<NightlyResult<V2ApproveOutcome>>;
    declineDevice(deviceId: string): Promise<NightlyResult<null>>;
    claimSponsorship(deviceId: string, sponsorCode: string): Promise<NightlyResult<null>>;
    sponsorPortal(): Promise<NightlyResult<V2PortalData>>;
    createSponsorCode(): Promise<NightlyResult<string>>;
    removeSeat(accountId: string): Promise<NightlyResult<null>>;
};

/**
 * The contract leaves device and account ids opaque; this bounds their shape so a drifted reply is rejected and the ids
 * stay safe to carry in forms. Account ids are `auth.users.id` UUIDs today, device ids are not specified.
 */
export const V2_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
/** Bounds a displayed sponsor code; the contract does not fix its format, so only its alphabet and length are checked. */
const SPONSOR_CODE_DISPLAY_PATTERN = /^[A-Za-z0-9-]{4,64}$/u;

/**
 * Builds the v2 client for one signed-in account: every call sends the website key and the account's Supabase access
 * token, from which the Edge Function resolves the account; the website never names an account itself.
 */
export function createNightlyV2Client(
    config: NightlyConfig | null,
    accessToken: string,
    fetcher: NightlyFetch,
    log: NightlyLogger,
): NightlyV2Client {
    const call = createFunctionCall(config, fetcher, log, { authorization: `Bearer ${accessToken}` });
    return {
        approveDevice: (userCode) => call("/v2/device/approve", { user_code: userCode }, decodeApproveOutcome),
        declineDevice: (deviceId) => call("/v2/device/decline", { device_id: deviceId }, decodeOutcome("declined")),
        claimSponsorship: (deviceId, sponsorCode) =>
            call("/v2/sponsorship/claim", { device_id: deviceId, sponsor_code: sponsorCode }, decodeOutcome("sponsored-approved")),
        sponsorPortal: () => call("/v2/sponsor/portal", {}, decodeV2Portal),
        createSponsorCode: () => call("/v2/sponsor/code", {}, decodeSponsorCode),
        removeSeat: (accountId) => call("/v2/sponsor/remove", { account_id: accountId }, decodeRemoved),
    };
}

/** Whether a value is an id the contract's replies or the website's forms may carry. */
export function isV2Id(value: unknown): value is string {
    return typeof value === "string" && V2_ID_PATTERN.test(value);
}

/** Validates the three `/v2/device/approve` outcomes. */
export function decodeApproveOutcome(body: unknown): V2ApproveOutcome | undefined {
    if (!isRecord(body)) return undefined;
    if (body.outcome === "approved" || body.outcome === "sponsored-approved") return { outcome: body.outcome };
    if (body.outcome !== "needs-sponsor" || !isV2Id(body.device_id)) return undefined;
    return { outcome: "needs-sponsor", deviceId: body.device_id, previousSponsorRevoked: body.previous_sponsor_revoked === true };
}

/** Builds a decoder for a reply whose only content is a fixed `outcome`; null is the success value. */
function decodeOutcome(expected: string): (body: unknown) => null | undefined {
    return (body) => (isRecord(body) && body.outcome === expected ? null : undefined);
}

/** Validates the portal reply; one malformed seat or a missing seat limit means contract drift, so all of it is rejected. */
export function decodeV2Portal(body: unknown): V2PortalData | undefined {
    if (!isRecord(body) || !Array.isArray(body.seats)) return undefined;
    if (typeof body.seat_limit !== "number" || !Number.isSafeInteger(body.seat_limit) || body.seat_limit < 0) return undefined;
    const seats: V2Seat[] = [];
    for (const row of body.seats) {
        if (!isRecord(row) || !isV2Id(row.account_id)) return undefined;
        seats.push({ accountId: row.account_id, label: isValidUsername(row.label) ? row.label : null, createdAt: seatDate(row.created_at) });
    }
    return { seats, seatLimit: body.seat_limit };
}

/** Reads a seat timestamp sent as epoch seconds; anything else reads as unknown. */
function seatDate(value: unknown): Date | null {
    if (typeof value !== "number") return null;
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** Validates the freshly created sponsor code. */
function decodeSponsorCode(body: unknown): string | undefined {
    if (!isRecord(body) || typeof body.sponsor_code !== "string" || !SPONSOR_CODE_DISPLAY_PATTERN.test(body.sponsor_code)) return undefined;
    return body.sponsor_code;
}

/** Validates a seat removal's `{removed: true}`. */
function decodeRemoved(body: unknown): null | undefined {
    return isRecord(body) && body.removed === true ? null : undefined;
}
