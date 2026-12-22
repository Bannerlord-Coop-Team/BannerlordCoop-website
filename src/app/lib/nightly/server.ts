import "server-only";
import { createNightlyClient, type NightlyClient } from "./client";
import { readNightlyConfig } from "./config";
import { configOrReport, globalFetch, logError } from "./server-effects";

/** Composition root: wires the nightly client to the Worker's server-only env, the global fetch and console logging. */
export function getNightlyClient(): NightlyClient {
    const config = configOrReport(readNightlyConfig({
        NIGHTLY_FUNCTION_URL: process.env.NIGHTLY_FUNCTION_URL,
        NIGHTLY_WEBSITE_KEY: process.env.NIGHTLY_WEBSITE_KEY,
        NODE_ENV: process.env.NODE_ENV,
    }));
    return createNightlyClient(config, globalFetch, logError);
}
