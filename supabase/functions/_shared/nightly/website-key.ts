import { configurationInvalid, hasMinimumLength } from "./configuration.ts";
import { WEBSITE_KEY_HEADER } from "./formats.ts";
import { GatewayError } from "./http.ts";
import { secretsEqual } from "./tokens.ts";

// The key the website shares with both gateway versions: its check at boot and on each website request.

/** Shortest plausible shared website key. */
const MINIMUM_WEBSITE_KEY_LENGTH = 32;

/** Refuses a missing or implausibly short website key at boot. */
export function assertWebsiteKey(websiteKey: unknown): void {
    if (!hasMinimumLength(websiteKey, MINIMUM_WEBSITE_KEY_LENGTH)) throw configurationInvalid("websiteKey");
}

/** Refuses a request without the configured website key: `401 unauthorized`. */
export function requireWebsiteKey(request: Request, websiteKey: string): void {
    const provided = request.headers.get(WEBSITE_KEY_HEADER);
    if (provided === null || !secretsEqual(websiteKey, provided)) throw new GatewayError(401, "unauthorized");
}
