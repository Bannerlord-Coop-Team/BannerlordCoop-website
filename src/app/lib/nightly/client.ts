import {
    DEVICE_ID_PATTERN,
    isDiscordSnowflake,
    SPONSOR_CODE_PATTERN,
} from "../../../../supabase/functions/_shared/nightly/formats";
import type { NightlyConfig } from "./config";
import type { NightlyLogger } from "./diagnostics";
import { isValidUsername, seatDate, SESSION_TOKEN_PATTERN } from "./formats";
import { createFunctionCall, isRecord, type NightlyFailure, type NightlyFetch, type NightlyResult } from "./function-call";

/** A device waiting for a sponsor code: decoded from `needs-sponsor` and carried by the claim cookie to the claim form. */
export type PendingClaim = { deviceId: string; username: string; previousSponsorRevoked: boolean };

/** Validates untrusted claim fields into a pending claim; null when the device id or username is malformed. */
export function toPendingClaim(deviceId: unknown, username: unknown, previousSponsorRevoked: unknown): PendingClaim | null {
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) return null;
    if (!isValidUsername(username)) return null;
    return { deviceId, username, previousSponsorRevoked: previousSponsorRevoked === true };
}

export type OAuthOutcome =
    | { outcome: "approved" }
    | { outcome: "sponsored-approved" }
    | { outcome: "needs-sponsor"; claim: PendingClaim }
    | { outcome: "portal"; session: string; expiresIn: number };

export type SponsorSeat = { discordUserId: string; createdAt: Date | null };
export type SponsorPortalData = { seats: SponsorSeat[] };

export type NightlyClient = {
    startDeviceOAuth(userCode: string): Promise<NightlyResult<string>>;
    startSponsorOAuth(): Promise<NightlyResult<string>>;
    completeOAuth(code: string, state: string): Promise<NightlyResult<OAuthOutcome>>;
    claimSponsorship(deviceId: string, sponsorCode: string): Promise<NightlyResult<null>>;
    sponsorPortal(session: string): Promise<NightlyResult<SponsorPortalData>>;
    createSponsorCode(session: string): Promise<NightlyResult<string>>;
    removeSponsoredAccount(session: string, discordUserId: string): Promise<NightlyResult<null>>;
};

const FORBIDDEN_STATUS = 403;
/** The contract's 403 code for a Discord user who no longer holds a qualifying role. */
const ROLE_REQUIRED_CODE = "supporter_role_required";
const DISCORD_AUTHORIZE_ORIGIN = "https://discord.com";
const DISCORD_AUTHORIZE_PATHS = new Set(["/oauth2/authorize", "/api/oauth2/authorize", "/api/v10/oauth2/authorize"]);

/** Builds the typed Edge Function client; fetch, config and logging are injected so tests never touch the network. */
export function createNightlyClient(
    config: NightlyConfig | null,
    fetcher: NightlyFetch,
    log: NightlyLogger,
): NightlyClient {
    const call = createFunctionCall(config, fetcher, log);
    return {
        startDeviceOAuth: (userCode) => call("/oauth/start", { purpose: "device", user_code: userCode }, decodeAuthorizeUrl),
        startSponsorOAuth: () => call("/oauth/start", { purpose: "sponsor-portal" }, decodeAuthorizeUrl),
        completeOAuth: (code, state) => call("/oauth/complete", { code, state }, decodeOAuthOutcome),
        claimSponsorship: (deviceId, sponsorCode) =>
            call("/sponsorship/claim", { device_id: deviceId, sponsor_code: sponsorCode }, decodeSponsoredApproval),
        sponsorPortal: (session) => call("/sponsor/portal", { session }, decodePortal),
        createSponsorCode: (session) => call("/sponsor/code", { session }, decodeSponsorCode),
        removeSponsoredAccount: (session, discordUserId) =>
            call("/sponsor/remove", { session, discord_user_id: discordUserId }, decodeEmpty),
    };
}

/** Whether the Edge Function refused the user because they no longer hold a qualifying role (the contract's 403 code). */
export function isEligibilityRejection(rejected: NightlyFailure): boolean {
    return rejected.status === FORBIDDEN_STATUS && rejected.code === ROLE_REQUIRED_CODE;
}

/** Accepts only a Discord authorize URL, so a compromised upstream cannot turn activation into an open redirect. */
function decodeAuthorizeUrl(body: unknown): string | undefined {
    if (!isRecord(body) || typeof body.authorize_url !== "string") return undefined;
    let url: URL;
    try {
        url = new URL(body.authorize_url);
    } catch {
        return undefined;
    }
    if (url.origin !== DISCORD_AUTHORIZE_ORIGIN || url.username || url.password) return undefined;
    if (!DISCORD_AUTHORIZE_PATHS.has(url.pathname)) return undefined;
    return url.href;
}

/** Validates the four `/oauth/complete` outcomes listed in the contract. */
export function decodeOAuthOutcome(body: unknown): OAuthOutcome | undefined {
    if (!isRecord(body)) return undefined;
    if (body.outcome === "approved" || body.outcome === "sponsored-approved") return { outcome: body.outcome };
    if (body.outcome === "portal") return decodePortalOutcome(body);
    if (body.outcome === "needs-sponsor") return decodeNeedsSponsor(body);
    return undefined;
}

/** Validates a sponsor-portal login outcome; the session lifetime must be a positive whole number of seconds. */
function decodePortalOutcome(body: Record<string, unknown>): OAuthOutcome | undefined {
    if (typeof body.session !== "string" || !SESSION_TOKEN_PATTERN.test(body.session)) return undefined;
    if (typeof body.expires_in !== "number") return undefined;
    const expiresIn = Math.floor(body.expires_in);
    if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0) return undefined;
    return { outcome: "portal", session: body.session, expiresIn };
}

/** Validates a needs-sponsor outcome into the pending claim the claim cookie carries to the claim form. */
function decodeNeedsSponsor(body: Record<string, unknown>): OAuthOutcome | undefined {
    const claim = toPendingClaim(body.device_id, body.username, body.previous_sponsor_revoked);
    if (claim === null) return undefined;
    return { outcome: "needs-sponsor", claim };
}

/** Validates the claim success body; `null` is the success value (the claim carries no payload), undefined a mismatch. */
function decodeSponsoredApproval(body: unknown): null | undefined {
    if (!isRecord(body) || body.outcome !== "sponsored-approved") return undefined;
    return null;
}

/** Validates the portal body; one malformed seat means contract drift, so the whole reply is rejected. */
export function decodePortal(body: unknown): SponsorPortalData | undefined {
    if (!isRecord(body) || !Array.isArray(body.seats)) return undefined;
    const seats: SponsorSeat[] = [];
    for (const row of body.seats) {
        const seat = decodeSeat(row);
        if (seat === undefined) return undefined;
        seats.push(seat);
    }
    return { seats };
}

/** Validates one seat row; undefined unless it is a record with a snowflake id (a bad date only reads as unknown). */
function decodeSeat(row: unknown): SponsorSeat | undefined {
    if (!isRecord(row) || !isDiscordSnowflake(row.discord_user_id)) return undefined;
    return { discordUserId: row.discord_user_id, createdAt: seatDate(row.created_at) };
}

/** Validates the freshly created sponsor code. */
function decodeSponsorCode(body: unknown): string | undefined {
    if (!isRecord(body) || typeof body.code !== "string" || !SPONSOR_CODE_PATTERN.test(body.code)) return undefined;
    return body.code;
}

/** Accepts the `204` (or any empty success) of a removal. */
function decodeEmpty(): null {
    return null;
}
