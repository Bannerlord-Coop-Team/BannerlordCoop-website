import "server-only";
import { createNightlyClient, type NightlyClient } from "./client";
import { readNightlyConfig } from "./config";
import { reportConfigInvalid } from "./diagnostics";
import { globalFetch, logError } from "./server-effects";

/** Composition root: wires the nightly client to the Worker's server-only env, the global fetch and console logging. */
export function getNightlyClient(): NightlyClient {
    const result = readNightlyConfig({
        NIGHTLY_FUNCTION_URL: process.env.NIGHTLY_FUNCTION_URL,
        NIGHTLY_WEBSITE_KEY: process.env.NIGHTLY_WEBSITE_KEY,
        NODE_ENV: process.env.NODE_ENV,
    });
    if (result.ok) return createNightlyClient(result.config, globalFetch, logError);
    reportConfigInvalid(logError, result.setting);
    return createNightlyClient(null, globalFetch, logError);
}
