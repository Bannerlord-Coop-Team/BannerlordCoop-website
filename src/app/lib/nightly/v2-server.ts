import "server-only";
import { getSupabaseServerClient } from "../supabase/server";
import type { NightlyFetch } from "./client";
import { readNightlyV2Config } from "./config";
import { reportConfigInvalid, type NightlyLogger } from "./diagnostics";
import { createNightlyV2Client, type NightlyV2Client } from "./v2-client";

// Wrapped rather than passed bare: Workers throw "Illegal invocation" when fetch is called with a foreign `this`.
const globalFetch: NightlyFetch = (input, init) => fetch(input, init);
const logError: NightlyLogger = (entry) => console.error(entry);

/** Composition root: the v2 client for the signed-in website account, or null when nobody is signed in. */
export async function getNightlyV2Client(): Promise<NightlyV2Client | null> {
    const accessToken = await readSignedInAccessToken();
    if (accessToken === null) return null;
    const result = readNightlyV2Config({
        NIGHTLY_V2_FUNCTION_URL: process.env.NIGHTLY_V2_FUNCTION_URL,
        NIGHTLY_WEBSITE_KEY: process.env.NIGHTLY_WEBSITE_KEY,
        NODE_ENV: process.env.NODE_ENV,
    });
    if (result.ok) return createNightlyV2Client(result.config, accessToken, globalFetch, logError);
    reportConfigInvalid(logError, result.setting);
    return createNightlyV2Client(null, accessToken, globalFetch, logError);
}

/** Reads the verified user's Supabase access token the way the account actions do; null when signed out. */
async function readSignedInAccessToken(): Promise<string | null> {
    const supabase = await getSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== user.id) return null;
    return session.access_token;
}
