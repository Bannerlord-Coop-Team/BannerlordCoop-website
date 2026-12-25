import { SPONSOR_CODE_PATTERN } from "../../../../supabase/functions/_shared/nightly/formats";
import { callFunction, isRecord, seatDate, type NightlyFetch, type NightlyResult } from "./client";
import type { NightlyConfig } from "./config";
import type { NightlyLogger } from "./diagnostics";

// The website side of nightly access v2 (nightly-gateway/V2_CONTRACT.md "Website routes").

/** `/v2/device/approve` outcomes; `needs-sponsor` names the device to claim or decline. */
export type V2ApproveOutcome =
    | { outcome: "approved" | "sponsored-approved" }
    | { outcome: "needs-sponsor"; deviceId: string; previousSponsorRevoked: boolean };

/** One website seat or Discord reservation. The removal handle is opaque to the browser. */
export type V2Seat = { accountId: string; label: string | null; createdAt: Date | null };
export type V2PortalData = { seats: V2Seat[]; seatLimit: number; discordLinked?: boolean };

/** The v2 routes, each called as the signed-in website account the client was built for. */
export type NightlyV2Client = ReturnType<typeof createNightlyV2Client>;

/** Builds the client for one account; the Edge Function resolves the account from its Supabase access token. */
export function createNightlyV2Client(config: NightlyConfig | null, accessToken: string, fetcher: NightlyFetch, log: NightlyLogger) {
    const call = async <T>(path: string, body: unknown, decode: (reply: Record<string, unknown>) => T | undefined): Promise<NightlyResult<T>> => {
        if (config === null) return { ok: false, status: 0, code: "not_configured" };
        const transport = { config, fetcher, log, authorization: `Bearer ${accessToken}` };
        return callFunction(transport, path, body, (reply) => (isRecord(reply) ? decode(reply) : undefined));
    };
    return {
        approveDevice: (userCode: string) => call("/v2/device/approve", { user_code: userCode }, decodeApproval),
        declineDevice: (deviceId: string) =>
            call("/v2/device/decline", { device_id: deviceId }, (reply) => reply.outcome === "declined" || undefined),
        claimSponsorship: (deviceId: string, sponsorCode: string) =>
            call("/v2/sponsorship/claim", { device_id: deviceId, sponsor_code: sponsorCode }, (reply) => reply.outcome === "sponsored-approved" || undefined),
        sponsorPortal: () => call("/v2/sponsor/portal", {}, decodePortal),
        createSponsorCode: () => call("/v2/sponsor/code", {}, ({ sponsor_code: code }) =>
            (typeof code === "string" && SPONSOR_CODE_PATTERN.test(code) ? code : undefined)),
        removeSeat: (accountId: string) => call("/v2/sponsor/remove", { account_id: accountId }, (reply) => reply.removed === true || undefined),
    };
}

/** Decodes an approval; undefined when the reply does not match the contract. */
function decodeApproval(reply: Record<string, unknown>): V2ApproveOutcome | undefined {
    if (reply.outcome === "approved" || reply.outcome === "sponsored-approved") return { outcome: reply.outcome };
    if (reply.outcome !== "needs-sponsor" || typeof reply.device_id !== "string") return undefined;
    return { outcome: "needs-sponsor", deviceId: reply.device_id, previousSponsorRevoked: reply.previous_sponsor_revoked === true };
}

/** Decodes the portal; one malformed seat rejects the whole reply. */
function decodePortal(reply: Record<string, unknown>): V2PortalData | undefined {
    if (typeof reply.seat_limit !== "number" || !Array.isArray(reply.seats)) return undefined;
    const seats: V2Seat[] = [];
    for (const seat of reply.seats) {
        if (!isRecord(seat) || typeof seat.account_id !== "string") return undefined;
        seats.push({ accountId: seat.account_id, label: typeof seat.label === "string" ? seat.label : null, createdAt: seatDate(seat.created_at) });
    }
    const data: V2PortalData = { seats, seatLimit: reply.seat_limit };
    if (typeof reply.discord_linked === "boolean") data.discordLinked = reply.discord_linked;
    return data;
}
