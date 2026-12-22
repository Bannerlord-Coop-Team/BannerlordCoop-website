// Website-only formats. Contract wire formats live in supabase/functions/_shared/nightly/formats.ts.
import {
    MAXIMUM_SPONSOR_CODE_LENGTH,
    normalizeSponsorCode,
    SECRET_TOKEN_PATTERN,
} from "../../../../supabase/functions/_shared/nightly/formats";

/** The sponsor-portal session token carried in the `nightly_sponsor` cookie. */
export const SESSION_TOKEN_PATTERN = SECRET_TOKEN_PATTERN;
/** The `{error}` code of a failed Edge Function call. */
export const ERROR_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
/** Longest Discord username the website carries or renders. */
const MAXIMUM_USERNAME_LENGTH = 100;

/** Whether a value is a non-empty username within the carried bound. */
export function isValidUsername(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && value.length <= MAXIMUM_USERNAME_LENGTH;
}

/** Normalizes a submitted sponsor code with the Edge Function's bounds; null when it is missing, blank or too long. */
export function usableSponsorCode(value: unknown): string | null {
    if (typeof value !== "string" || value.length > MAXIMUM_SPONSOR_CODE_LENGTH) return null;
    const code = normalizeSponsorCode(value);
    if (code.length === 0) return null;
    return code;
}

/** Reads a seat timestamp both contracts send as Unix seconds; anything else, or an out-of-range value, reads as unknown. */
export function seatDate(value: unknown): Date | null {
    if (typeof value !== "number") return null;
    const date = new Date(value * 1000);
    if (Number.isNaN(date.getTime())) return null;
    return date;
}
