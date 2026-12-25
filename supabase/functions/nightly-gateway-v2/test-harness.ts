import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { type EntitlementAdapter, Entitlements } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import { body, createGatewayDatabase, noLog, NOW, rows, singleConnectionDatabase, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";

// Fixtures for the v2 tests: scripted sign-in and funding over the real migrations, with one-line installer and website steps.

export const FUNCTION_URL = "https://wfvqnijwuyqjibhlcrhz.supabase.co/functions/v1/nightly-gateway-v2";
export const SPONSOR = "11111111-1111-4111-8111-111111111111";
export const FRIEND = "22222222-2222-4222-8222-222222222222";
export const OTHER = "33333333-3333-4333-8333-333333333333";

/** What the outside world does during a test. */
type V2Script = {
    funded: Set<string>;
    /** Accounts whose funding source fails. */
    unreadable: Set<string>;
    /** Epoch seconds. */
    now: number;
    authDown: boolean;
    /** Runs once, while the next funding check is under way: the moment another request can interfere. */
    duringFundingCheck?: () => Promise<unknown>;
};
/** A route's status and JSON body. */
export type Reply = { status: number; body: Record<string, unknown> };
type StartedDevice = { deviceCode: string; userCode: string };

/** Creates a database with every gateway migration and a stub of the Auth tables the routes read. */
export async function createV2Database(): Promise<PGlite> {
    const database = await createGatewayDatabase();
    await database.exec("create table auth.users (id uuid primary key, raw_user_meta_data jsonb);");
    return database;
}

/** Supabase Auth, where every account's access token is its own id. */
function scriptedAuth(script: V2Script): typeof fetch {
    return async (input, init) => {
        if (script.authDown) return new Response(null, { status: 503 });
        if (new URL(String(input)).pathname === "/rest/v1/rpc/website_session_context") return Response.json({ impersonationId: null });
        const id = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "");
        return [SPONSOR, FRIEND, OTHER].includes(id!) ? Response.json({ id }) : new Response(null, { status: 401 });
    };
}

/** A funding source answering from the script. */
function scriptedFunding(script: V2Script): EntitlementAdapter {
    return {
        name: "scripted",
        check: async (accountId) => {
            const before = script.funded.has(accountId);
            const step = script.duringFundingCheck;
            delete script.duringFundingCheck;
            await step?.();
            if (script.unreadable.has(accountId)) throw new Error("source_down");
            return before ? "funded" : "unfunded";
        },
    };
}

/** The v2 handler over an emptied schema where only SPONSOR is funded, its script, and the installer's and website's calls. */
export async function v2Gateway(database: PGlite, softRetirement = true) {
    await database.exec(`truncate nightly_gateway.device_sessions, nightly_gateway_v2.device_sessions, nightly_gateway_v2.download_sessions,
        nightly_gateway_v2.sponsorships, nightly_gateway_v2.sponsor_codes, nightly_gateway_v2.discord_subjects, nightly_gateway_v2.device_proofs,
        auth.identities, nightly_gateway.supporter_grants cascade`);
    const script: V2Script = { funded: new Set([SPONSOR]), unreadable: new Set(), now: NOW, authDown: false };
    const handler = createNightlyGatewayV2Handler({
        websiteKey: WEBSITE_KEY,
        supabaseUrl: "https://project.supabase.co",
        serviceRoleKey: "service-role",
        fetch: scriptedAuth(script),
        database: singleConnectionDatabase(database),
        entitlements: new Entitlements([scriptedFunding(script)], noLog),
        discordEntitlements: new Entitlements([scriptedFunding(script)], noLog),
        softRetirement,
        clock: () => script.now * 1000,
        log: noLog,
    });
    // Posts to a route and decodes its reply.
    const post = async (path: string, payload: string, headers: Record<string, string>): Promise<Reply> => {
        const response = await handler(new Request(`${FUNCTION_URL}${path}`, { method: "POST", body: payload, headers }));
        return { status: response.status, body: await body(response) };
    };
    const installer = (path: string, form: string) => post(path, form, { "content-type": "application/x-www-form-urlencoded" });
    const website = (accountId: string, path: string, payload: unknown = {}) => post(path, JSON.stringify(payload), {
        "content-type": "application/json", "x-nightly-website-key": WEBSITE_KEY, authorization: `Bearer ${accountId}`,
    });
    const start = async (): Promise<StartedDevice> => {
        const { body: session } = await installer("/v2/device/sessions", "client=installer");
        return { deviceCode: session.device_code as string, userCode: session.user_code as string };
    };
    const approve = (accountId: string, device: StartedDevice) => website(accountId, "/v2/device/approve", { user_code: device.userCode });
    return {
        script, handler, post, website, start, approve,
        poll: (device: StartedDevice) => installer("/v2/device/token", `device_code=${device.deviceCode}`),
        claim: (accountId: string, deviceId: unknown, code: unknown) =>
            website(accountId, "/v2/sponsorship/claim", { device_id: deviceId, sponsor_code: code }),
        /** Starts a device and signs an unfunded account in for it, so it waits for a sponsor code. */
        park: async (accountId: string): Promise<StartedDevice & { id: unknown }> => {
            const device = await start();
            const reply = await approve(accountId, device);
            assert.equal(reply.body.outcome, "needs-sponsor");
            return { ...device, id: reply.body.device_id };
        },
        newCode: async (sponsorId = SPONSOR) => (await website(sponsorId, "/v2/sponsor/code")).body.sponsor_code,
        /** How much one sponsor holds: seats, code and issued downloads. */
        holdings: async (sponsorId = SPONSOR) => (await rows<{ seats: number; codes: number; downloads: number }>(database, `select
            (select count(*)::int from nightly_gateway_v2.sponsorships where supporter_account_id = $1 and revoked_at is null) as seats,
            (select count(*)::int from nightly_gateway_v2.sponsor_codes where supporter_account_id = $1 and revoked_at is null) as codes,
            (select count(*)::int from nightly_gateway_v2.download_sessions where sponsor_account_id = $1 and expires_at >= $2 and expires_at > created_at) as downloads`, [sponsorId, script.now]))[0],
    };
}
