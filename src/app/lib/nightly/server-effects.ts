import "server-only";
import type { NightlyConfig, NightlyConfigResult } from "./config";
import { reportConfigInvalid, type NightlyLogger } from "./diagnostics";
import type { NightlyFetch } from "./function-call";

// The real side effects both nightly composition roots (server.ts, v2-server.ts) inject into their clients, and the
// config handling they share.

/** Wrapped rather than passed bare: Workers throw "Illegal invocation" when fetch is called with a foreign `this`. */
export const globalFetch: NightlyFetch = (input, init) => fetch(input, init);
/** Writes one structured entry to the Worker's error log. */
export const logError: NightlyLogger = (entry) => console.error(entry);

/** The validated config, or null after logging the invalid setting; a client built with null fails every call closed. */
export function configOrReport(result: NightlyConfigResult): NightlyConfig | null {
    if (result.ok) return result.config;
    reportConfigInvalid(logError, result.setting);
    return null;
}
