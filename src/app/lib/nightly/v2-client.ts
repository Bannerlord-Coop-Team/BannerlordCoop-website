import { isAccountId, isAccountLabel, isDeviceId } from "../../../../supabase/functions/_shared/nightly/formats";
import type { NightlyConfig } from "./config";
import { decodeOutcome, decodeSeats, decodeSponsorCode } from "./decoders";
import type { NightlyLogger } from "./diagnostics";
import { seatDate } from "./formats";
import { createFunctionCall, isRecord, type NightlyFetch, type NightlyResult } from "./function-call";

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
        createSponsorCode: () => call("/v2/sponsor/code", {}, decodeSponsorCode("sponsor_code")),
        removeSeat: (accountId) => call("/v2/sponsor/remove", { account_id: accountId }, decodeRemoved),
    };
}

/** Validates the three `/v2/device/approve` outcomes. */
function decodeApproveOutcome(body: unknown): V2ApproveOutcome | undefined {
    if (!isRecord(body)) return undefined;
    if (body.outcome === "approved" || body.outcome === "sponsored-approved") return { outcome: body.outcome };
    if (body.outcome !== "needs-sponsor" || !isDeviceId(body.device_id)) return undefined;
    return { outcome: "needs-sponsor", deviceId: body.device_id, previousSponsorRevoked: body.previous_sponsor_revoked === true };
}

/** Validates the portal reply: its seats and the seat limit, which v2 always sends. */
function decodeV2Portal(body: unknown): V2PortalData | undefined {
    if (!isRecord(body)) return undefined;
    if (typeof body.seat_limit !== "number" || !Number.isSafeInteger(body.seat_limit) || body.seat_limit < 0) return undefined;
    const seats = decodeSeats(body.seats, decodeV2Seat);
    if (seats === undefined) return undefined;
    return { seats, seatLimit: body.seat_limit };
}

/** Validates one seat row; undefined unless it is a record with an account id (a bad label or date only reads as unknown). */
function decodeV2Seat(row: unknown): V2Seat | undefined {
    if (!isRecord(row) || !isAccountId(row.account_id)) return undefined;
    return { accountId: row.account_id, label: isAccountLabel(row.label) ? row.label : null, createdAt: seatDate(row.created_at) };
}

/** Validates a seat removal's `{removed: true}`; null is the success value, undefined a mismatch. */
function decodeRemoved(body: unknown): null | undefined {
    if (!isRecord(body) || body.removed !== true) return undefined;
    return null;
}
