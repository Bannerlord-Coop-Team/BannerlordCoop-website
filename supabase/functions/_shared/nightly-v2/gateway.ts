import { configurationInvalid, hasMinimumLength } from "../nightly/configuration.ts";
import { type GatewayDatabase, driverCode } from "../nightly/database.ts";
import { WEBSITE_KEY_HEADER } from "../nightly/formats.ts";
import { errorJson, GatewayError, json, readJsonObject } from "../nightly/http.ts";
import type { GatewayLog } from "../nightly/log.ts";
import { cryptoRandomBytes, type RandomBytes, secretsEqual } from "../nightly/tokens.ts";
import type { AccountDirectory } from "./accounts.ts";
import type { V2Context } from "./context.ts";
import { approveDevice, createDeviceSession, declineDevice, pollDeviceSession } from "./device.ts";
import type { Entitlements } from "./entitlements.ts";
import { claimSponsorship, createSponsorCode, removeSponsoredAccount, sponsorPortal } from "./sponsor.ts";

// The nightly-gateway-v2 Edge Function's request handler: installer device routes the Worker forwards unauthenticated,
// and website routes that need both the shared website key and the signed-in user's bearer token.

const FUNCTION_PREFIXES = Object.freeze(["/functions/v1/nightly-gateway-v2", "/nightly-gateway-v2"]);
const MINIMUM_WEBSITE_KEY_LENGTH = 32;
const SAFE_ERROR_CODE_PATTERN = /^[a-z0-9_]{1,64}$/u;

type InstallerRoute = (context: V2Context, request: Request) => Promise<Response>;
type WebsiteRoute = (context: V2Context, accountId: string, body: Record<string, unknown>) => Promise<Response>;

const INSTALLER_ROUTES: Readonly<Record<string, InstallerRoute>> = Object.freeze({
    "/v2/device/sessions": (context) => createDeviceSession(context),
    "/v2/device/token": pollDeviceSession,
});

const WEBSITE_ROUTES: Readonly<Record<string, WebsiteRoute>> = Object.freeze({
    "/v2/device/approve": approveDevice,
    "/v2/device/decline": declineDevice,
    "/v2/sponsorship/claim": claimSponsorship,
    "/v2/sponsor/portal": (context, accountId) => sponsorPortal(context, accountId),
    "/v2/sponsor/code": (context, accountId) => createSponsorCode(context, accountId),
    "/v2/sponsor/remove": removeSponsoredAccount,
});

/** Settings and collaborators the v2 handler is built from; tests pass fakes for accounts and entitlements. */
export type NightlyGatewayV2Options = {
    websiteKey: string;
    database: GatewayDatabase;
    accounts: AccountDirectory;
    entitlements: Entitlements;
    clock?: () => number;
    random?: RandomBytes;
    log: GatewayLog;
};

/** Builds the v2 request handler; refuses to start with an implausible website key. */
export function createNightlyGatewayV2Handler(options: NightlyGatewayV2Options): (request: Request) => Promise<Response> {
    if (!hasMinimumLength(options.websiteKey, MINIMUM_WEBSITE_KEY_LENGTH)) throw configurationInvalid("websiteKey");
    const clock = options.clock ?? Date.now;
    const context: V2Context = {
        db: options.database,
        accounts: options.accounts,
        entitlements: options.entitlements,
        now: () => Math.floor(clock() / 1000),
        random: options.random ?? cryptoRandomBytes,
    };
    return async (request) => {
        try {
            return await route(context, options.websiteKey, request);
        } catch (error) {
            return failureResponse(request, error, options.log);
        }
    };
}

/** Dispatches a POST by its function-relative path; anything else is `404 not_found`. */
async function route(context: V2Context, websiteKey: string, request: Request): Promise<Response> {
    const path = functionPath(new URL(request.url).pathname);
    if (request.method !== "POST" || path === null) throw new GatewayError(404, "not_found");
    const installerRoute = INSTALLER_ROUTES[path];
    if (installerRoute !== undefined) return installerRoute(context, request);
    const websiteRoute = WEBSITE_ROUTES[path];
    if (websiteRoute === undefined) throw new GatewayError(404, "not_found");
    const provided = request.headers.get(WEBSITE_KEY_HEADER);
    if (provided === null || !secretsEqual(websiteKey, provided)) throw new GatewayError(401, "unauthorized");
    const accountId = await context.accounts.authenticate(request.headers.get("authorization"));
    return websiteRoute(context, accountId, await readJsonObject(request));
}

/** Strips the Edge Function prefix the runtime may include; paths outside the function are null. */
function functionPath(pathname: string): string | null {
    const prefix = FUNCTION_PREFIXES.find((candidate) => pathname.startsWith(`${candidate}/`));
    return prefix === undefined ? null : pathname.slice(prefix.length);
}

/** Maps a gateway error to its JSON envelope and anything else to a logged `500 internal_error` (codes only). */
function failureResponse(request: Request, error: unknown, log: GatewayLog): Response {
    const failure = { event: "nightly_gateway_v2_request_failed", path: new URL(request.url).pathname };
    if (error instanceof GatewayError) {
        log({ ...failure, error: error.code });
        return errorJson(error);
    }
    const message = error instanceof Error && SAFE_ERROR_CODE_PATTERN.test(error.message) ? { message: error.message } : {};
    log({ ...failure, error: "internal_error", cause: error instanceof Error ? error.name : typeof error, ...message, ...driverCode(error) });
    return json({ error: "internal_error" }, 500);
}
