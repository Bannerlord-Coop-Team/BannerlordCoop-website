import { WEBSITE_KEY_HEADER } from "./formats.ts";
import { GatewayError } from "./http.ts";
import { secretsEqual } from "./tokens.ts";

// Setting checks shared by both gateways and their Discord client: a length floor for secrets, the configuration
// error, which names the invalid setting but never its value, and the check of a request against the website key.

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

/** Whether a configured secret is a string of at least `minimum` characters. */
export function hasMinimumLength(value: unknown, minimum: number): boolean {
    return typeof value === "string" && value.length >= minimum;
}

/** The boot error for one implausible setting, naming the setting but never its value. */
export function configurationInvalid(setting: string): Error {
    return new Error(`nightly_gateway_configuration_invalid: ${setting}`);
}
