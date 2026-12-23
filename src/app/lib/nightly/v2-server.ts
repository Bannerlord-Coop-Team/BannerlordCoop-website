import "server-only";
import { isSignedOutAuthError } from "../auth/admin-actor";
import { getSupabaseServerClient } from "../supabase/server";
import type { NightlyFetch } from "./client";
import { readNightlyConfig } from "./config";
import { reportConfigInvalid, type NightlyLogger } from "./diagnostics";
import { createNightlyV2Client, type NightlyV2Client } from "./v2-client";

// Wrapped rather than passed bare: Workers throw "Illegal invocation" when fetch is called with a foreign `this`.
const globalFetch: NightlyFetch = (input, init) => fetch(input, init);
const logError: NightlyLogger = (entry) => console.error(entry);

/** Composition root: the v2 client for the signed-in website account, or null when nobody is signed in. */
export async function getNightlyV2Client(): Promise<NightlyV2Client | null> {
    const accessToken = await readSignedInAccessToken();
    if (accessToken === null) return null;
    const result = readNightlyConfig({
        NIGHTLY_V2_FUNCTION_URL: process.env.NIGHTLY_V2_FUNCTION_URL,
        NIGHTLY_WEBSITE_KEY: process.env.NIGHTLY_WEBSITE_KEY,
        NODE_ENV: process.env.NODE_ENV,
    }, "NIGHTLY_V2_FUNCTION_URL");
    if (!result.ok) reportConfigInvalid(logError, result.setting);
    return createNightlyV2Client(result.ok ? result.config : null, accessToken, globalFetch, logError);
}

/** The verified user's access token, or null when signed out. An Auth outage throws, so v2/error.tsx shows instead of sign-in. */
async function readSignedInAccessToken(): Promise<string | null> {
    const { auth } = await getSupabaseServerClient();
    const { data: { user }, error: userError } = await auth.getUser();
    if (userError && !isSignedOutAuthError(userError)) throw userError;
    if (!user) return null;
    const { data: { session }, error: sessionError } = await auth.getSession();
    if (sessionError && !isSignedOutAuthError(sessionError)) throw sessionError;
    return session?.user.id === user.id ? session.access_token : null;
}
