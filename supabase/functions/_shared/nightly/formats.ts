// Wire formats of the nightly gateway contract (docs/nightly-backend-contract.md), shared by the Edge Function
// and the website. Dependency-free on purpose so Next.js can import it without Deno or Node built-ins.

/** Contract secrets (device code, access token, OAuth state, sponsor session): 32 random bytes, base64url (43 chars). */
export const SECRET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
/** The installer's `XXXX-XXXX` user code from the unambiguous `A-Z2-9` alphabet. */
export const USER_CODE_PATTERN = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/u;
/** A sponsor code as issued: three groups of four from the same alphabet. */
export const SPONSOR_CODE_PATTERN = /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/u;
/** Longest Discord OAuth authorization code accepted on the callback. */
const MAXIMUM_OAUTH_CODE_LENGTH = 512;
/** Longest sponsor code text accepted from a form before normalization. */
export const MAXIMUM_SPONSOR_CODE_LENGTH = 128;
const LOWERCASE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** Device session ids are lowercase RFC 4122 UUIDs. */
const DEVICE_ID_PATTERN = LOWERCASE_UUID_PATTERN;
/** Website account ids (v2) are `auth.users.id`, lowercase UUIDs. */
const ACCOUNT_ID_PATTERN = LOWERCASE_UUID_PATTERN;
/** Longest website display name (v2) a sponsor sees, in Unicode code points. */
export const MAXIMUM_ACCOUNT_LABEL_LENGTH = 64;
/** A Discord user id (snowflake). */
const DISCORD_SNOWFLAKE_PATTERN = /^\d{17,20}$/u;
/** Header carrying the shared secret on every website-to-Edge-Function request. */
export const WEBSITE_KEY_HEADER = "x-nightly-website-key";

/** Whether a value is a Discord snowflake ID string. */
export function isDiscordSnowflake(value: unknown): value is string {
    return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value);
}

/** Whether a value is a device session id. */
export function isDeviceId(value: unknown): value is string {
    return typeof value === "string" && DEVICE_ID_PATTERN.test(value);
}

/** A well-formed `/sponsorship/claim` body: a device session ID and a plausibly sized sponsor code. */
type ClaimRequest = { device_id: string; sponsor_code: string };

/** Whether a website body is a well-formed sponsorship claim. */
export function isValidClaimRequest(body: Record<string, unknown>): body is Record<string, unknown> & ClaimRequest {
    const { device_id: deviceId, sponsor_code: sponsorCode } = body;
    return isDeviceId(deviceId)
        && typeof sponsorCode === "string" && sponsorCode.length <= MAXIMUM_SPONSOR_CODE_LENGTH;
}

/** Whether a value is a website account id. */
export function isAccountId(value: unknown): value is string {
    return typeof value === "string" && ACCOUNT_ID_PATTERN.test(value);
}

/** Whether a value is a non-empty account label within the limit, counted in code points as the Edge Function cuts it. */
export function isAccountLabel(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && Array.from(value).length <= MAXIMUM_ACCOUNT_LABEL_LENGTH;
}

/** Whether an OAuth callback carries a non-empty, bounded Discord authorization code and a well-formed gateway state. */
export function isWellFormedOAuthCallback(fields: { code?: unknown; state?: unknown }): fields is { code: string; state: string } {
    const { code, state } = fields;
    return typeof code === "string" && code.length > 0 && code.length <= MAXIMUM_OAUTH_CODE_LENGTH
        && typeof state === "string" && SECRET_TOKEN_PATTERN.test(state);
}

/** A typed installer user code in its issued form, ignoring case and padding, or null when it is not one. */
export function parseUserCode(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const code = value.trim().toUpperCase();
    return USER_CODE_PATTERN.test(code) ? code : null;
}

/** Normalizes a typed sponsor code before validation and hashing, so case and padding do not matter. */
export function normalizeSponsorCode(value: string): string {
    return value.trim().toUpperCase();
}
