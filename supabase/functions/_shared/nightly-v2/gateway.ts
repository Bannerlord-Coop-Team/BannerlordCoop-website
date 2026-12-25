import type { GatewayDatabase } from "../nightly/database.ts";
import { WEBSITE_KEY_HEADER } from "../nightly/formats.ts";
import { unexpectedCause } from "../nightly/gateway.ts";
import { errorJson, GatewayError, json, readJsonObject } from "../nightly/http.ts";
import type { GatewayLog } from "../nightly/log.ts";
import { cryptoRandomBytes, secretsEqual } from "../nightly/tokens.ts";
import { authenticateWebsiteUser, WebsiteUnauthorized } from "../session-context.ts";
import type { V2Context } from "./context.ts";
import { approveDevice, createDeviceSession, declineDevice, pollDeviceSession } from "./device.ts";
import type { Entitlements } from "./entitlements.ts";
import { claimSponsorship, createSponsorCode, removeSponsoredAccount, sponsorPortal } from "./sponsor.ts";

const FUNCTION_PREFIX = /^(?:\/functions\/v1)?\/nightly-gateway-v2/u;

type InstallerRoute = (context: V2Context, request: Request) => Promise<Response>;
type WebsiteRoute = (context: V2Context, accountId: string, body: Record<string, unknown>) => Promise<Response>;

/** Routes the Worker forwards from installers, unauthenticated. */
const INSTALLER_ROUTES: Readonly<Record<string, InstallerRoute>> = Object.freeze({
    "/v2/device/sessions": createDeviceSession,
    "/v2/device/token": pollDeviceSession,
});

/** Routes that need the website key and the signed-in user's bearer token. */
const WEBSITE_ROUTES: Readonly<Record<string, WebsiteRoute>> = Object.freeze({
    "/v2/device/approve": approveDevice,
    "/v2/device/decline": declineDevice,
    "/v2/sponsorship/claim": claimSponsorship,
    "/v2/sponsor/portal": sponsorPortal,
    "/v2/sponsor/code": createSponsorCode,
    "/v2/sponsor/remove": removeSponsoredAccount,
});

/** Secrets and collaborators of the v2 handler; everything platform-bound is injected. */
export type NightlyGatewayV2Options = {
    websiteKey: string;
    supabaseUrl: string;
    serviceRoleKey: string;
    fetch: typeof fetch;
    database: GatewayDatabase;
    entitlements: Entitlements;
    discordEntitlements: Entitlements;
    softRetirement?: boolean;
    clock?: () => number;
    log: GatewayLog;
};

/** Builds the nightly-gateway-v2 request handler. */
export function createNightlyGatewayV2Handler(options: NightlyGatewayV2Options): (request: Request) => Promise<Response> {
    const clock = options.clock ?? Date.now;
    const context: V2Context = {
        db: options.database,
        checkWebsite: (id, tx) => options.entitlements.check(id, tx),
        checkDiscord: (id) => options.discordEntitlements.check(id),
        softRetirement: options.softRetirement ?? false,
        now: () => Math.floor(clock() / 1000),
        random: cryptoRandomBytes,
    };
    return async (request) => {
        try {
            return await route(context, options, request);
        } catch (error) {
            return failureResponse(request, error, options.log);
        }
    };
}

/** Dispatches a POST by its function-relative path; anything else is `404 not_found`. */
async function route(context: V2Context, options: NightlyGatewayV2Options, request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(FUNCTION_PREFIX, "");
    if (request.method !== "POST") throw new GatewayError(404, "not_found");
    const installerRoute = INSTALLER_ROUTES[path];
    if (installerRoute !== undefined) return installerRoute(context, request);
    const websiteRoute = WEBSITE_ROUTES[path];
    if (websiteRoute === undefined) throw new GatewayError(404, "not_found");
    if (!secretsEqual(options.websiteKey, request.headers.get(WEBSITE_KEY_HEADER) ?? "")) throw new GatewayError(401, "unauthorized");
    const accountId = await authenticate(options, request);
    return websiteRoute(context, accountId, await readJsonObject(request));
}

/** The account a user token signs in; a missing or rejected one is `401 authorization_expired`, an Auth outage a 500. */
async function authenticate(options: NightlyGatewayV2Options, request: Request): Promise<string> {
    try {
        return await authenticateWebsiteUser({
            supabaseUrl: options.supabaseUrl,
            key: options.serviceRoleKey,
            authorization: request.headers.get("authorization"),
            action: "nightly.v2",
            fetch: options.fetch,
        });
    } catch (error) {
        if (error instanceof WebsiteUnauthorized) throw new GatewayError(401, "authorization_expired");
        throw new Error("website_auth_unavailable", { cause: error });
    }
}

/** Answers a failed request and logs it, by codes only; an unexpected error is `500 internal_error`. */
function failureResponse(request: Request, error: unknown, log: GatewayLog): Response {
    const failure = { event: "nightly_gateway_v2_request_failed", path: new URL(request.url).pathname };
    if (error instanceof GatewayError) {
        log({ ...failure, error: error.code });
        return errorJson(error);
    }
    log({ ...failure, error: "internal_error", ...unexpectedCause(error) });
    return json({ error: "internal_error" }, 500);
}
