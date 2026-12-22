import "server-only";
import type { NightlyLogger } from "./diagnostics";
import type { NightlyFetch } from "./function-call";

// The real side effects both nightly composition roots (server.ts, v2-server.ts) inject into their clients.

/** Wrapped rather than passed bare: Workers throw "Illegal invocation" when fetch is called with a foreign `this`. */
export const globalFetch: NightlyFetch = (input, init) => fetch(input, init);
/** Writes one structured entry to the Worker's error log. */
export const logError: NightlyLogger = (entry) => console.error(entry);
