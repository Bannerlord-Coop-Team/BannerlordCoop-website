import type { GatewayContext } from "./context.ts";
import type { GatewayDatabase } from "./database.ts";
import { createDeviceSession, pollDeviceSession } from "./device.ts";
import { assertWebsiteKey } from "./configuration.ts";
import { assertDiscordCredentials, createDiscordApi, type DiscordCredentials } from "./discord.ts";
import { failureResponse } from "./failures.ts";
import { WEBSITE_KEY_HEADER } from "./formats.ts";
import { functionPath, GatewayError, readJsonObject } from "./http.ts";
import type { GatewayLog } from "./log.ts";
import { completeOAuth, startOAuth } from "./oauth.ts";
import { claimSponsorship, createSponsorCode, removeSponsoredAccount, sponsorPortal } from "./sponsor.ts";
import { cryptoRandomBytes, type RandomBytes, secretsEqual } from "./tokens.ts";

const FUNCTION_PREFIXES = Object.freeze(["/functions/v1/nightly-gateway", "/nightly-gateway"]);

type InstallerRoute = (context: GatewayContext, request: Request) => Promise<Response>;
type WebsiteRoute = (context: GatewayContext, body: Record<string, unknown>) => Promise<Response>;

const INSTALLER_ROUTES: Readonly<Record<string, InstallerRoute>> = Object.freeze({
    "/v1/device/sessions": createDeviceSession,
    "/v1/device/token": pollDeviceSession,
});

const WEBSITE_ROUTES: Readonly<Record<string, WebsiteRoute>> = Object.freeze({
    "/oauth/start": startOAuth,
    "/oauth/complete": completeOAuth,
    "/sponsorship/claim": claimSponsorship,
    "/sponsor/portal": sponsorPortal,
    "/sponsor/code": createSponsorCode,
    "/sponsor/remove": removeSponsoredAccount,
});

/** Secrets and collaborators for the nightly-gateway Edge Function; everything platform-bound is injected. */
export type NightlyGatewayOptions = {
    websiteKey: string;
    discord: DiscordCredentials;
    fetch: typeof fetch;
    /** Pool-backed: each statement or transaction holds a connection only while it runs. */
    database: GatewayDatabase;
    /** Wall-clock milliseconds, like Date.now. */
    clock?: () => number;
    random?: RandomBytes;
    /** Receives one structured event per failed request; the composition root picks the sink. */
    log: GatewayLog;
};

/** Builds the Edge Function's request handler: installer device routes plus the website's JSON routes. */
export function createNightlyGatewayHandler(options: NightlyGatewayOptions): (request: Request) => Promise<Response> {
    assertConfiguration(options);
    const clock = options.clock ?? Date.now;
    const router = new GatewayRouter(options.websiteKey, {
        db: options.database,
        discord: createDiscordApi(options.discord, options.fetch),
        now: () => Math.floor(clock() / 1000),
        random: options.random ?? cryptoRandomBytes,
    });
    return async (request) => {
        try {
            return await router.route(request);
        } catch (error) {
            return failureResponse("nightly_gateway_request_failed", request, error, options.log);
        }
    };
}

// Authenticates each request for its route family and runs the route with the gateway's shared context.
class GatewayRouter {
    constructor(private readonly websiteKey: string, private readonly context: GatewayContext) {}

    /** Dispatches a request by its function-relative path; unknown paths and non-POSTs are `404 not_found`. */
    async route(request: Request): Promise<Response> {
        const path = functionPath(FUNCTION_PREFIXES, new URL(request.url).pathname);
        if (request.method !== "POST" || path === null) throw new GatewayError(404, "not_found");
        const installerRoute = INSTALLER_ROUTES[path];
        if (installerRoute !== undefined) return this.routeInstaller(request, installerRoute);
        const websiteRoute = WEBSITE_ROUTES[path];
        if (websiteRoute !== undefined) return this.routeWebsite(request, websiteRoute);
        throw new GatewayError(404, "not_found");
    }

    /** Runs an installer route; the Worker forwards these unauthenticated, as installers send them. */
    private async routeInstaller(request: Request, route: InstallerRoute): Promise<Response> {
        return route(this.context, request);
    }

    /** Requires the website key, parses the JSON body, then runs a website route. */
    private async routeWebsite(request: Request, route: WebsiteRoute): Promise<Response> {
        const provided = request.headers.get(WEBSITE_KEY_HEADER);
        if (provided === null || !secretsEqual(this.websiteKey, provided)) {
            throw new GatewayError(401, "unauthorized");
        }
        const body = await readJsonObject(request);
        return route(this.context, body);
    }
}

/** Refuses to start with a missing or implausible secret or setting instead of failing per request. */
function assertConfiguration(options: NightlyGatewayOptions): void {
    assertWebsiteKey(options.websiteKey);
    assertDiscordCredentials(options.discord);
}
