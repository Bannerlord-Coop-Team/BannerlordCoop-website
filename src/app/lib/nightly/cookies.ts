import { DEVICE_SESSION_SECONDS } from "../../../../supabase/functions/_shared/nightly/policy";
import { toPendingClaim, type PendingClaim } from "./client";

export const CLAIM_COOKIE = "nightly_claim";
/** The claim cookie lives as long as the device session it claims for. */
export const CLAIM_COOKIE_SECONDS = DEVICE_SESSION_SECONDS;

export type CookieOptions = {
    path: string;
    httpOnly: true;
    secure: true;
    sameSite: "lax";
    maxAge: number;
};

const MAXIMUM_CLAIM_COOKIE_LENGTH = 1024;
/** The unpadded base64url alphabet `encodeClaimContext` writes. */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;

/** Claim cookie attributes (contract §2: Path=/nightly; HttpOnly; Secure; SameSite=Lax). */
export function nightlyCookieOptions(maxAge: number): CookieOptions {
    return { path: "/nightly", httpOnly: true, secure: true, sameSite: "lax", maxAge };
}

/** The read side of a request's cookie store, as Next's `cookies()` returns it. */
export type CookieReader = { get(name: string): { value: string } | undefined };

/** Reads the pending claim from the request's cookies; a missing or malformed one reads as null. */
export function readClaimCookie(jar: CookieReader): PendingClaim | null {
    return decodeClaimContext(jar.get(CLAIM_COOKIE)?.value);
}

/** Encodes a pending claim as base64url JSON, which is cookie-safe for any Discord username. */
export function encodeClaimContext(context: PendingClaim): string {
    const { deviceId, username, previousSponsorRevoked } = context;
    return Buffer.from(JSON.stringify({ deviceId, username, previousSponsorRevoked })).toString("base64url");
}

/** Decodes and validates a claim cookie; anything malformed reads as no pending claim. */
export function decodeClaimContext(value: string | undefined): PendingClaim | null {
    if (!value || value.length > MAXIMUM_CLAIM_COOKIE_LENGTH || !BASE64URL_PATTERN.test(value)) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    } catch {
        return null;
    }
    if (typeof parsed !== "object" || parsed === null) return null;
    const { deviceId, username, previousSponsorRevoked } = parsed as Record<string, unknown>;
    return toPendingClaim(deviceId, username, previousSponsorRevoked);
}
