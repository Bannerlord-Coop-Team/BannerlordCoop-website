import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import type { GatewayDatabase } from "../_shared/nightly/database.ts";
import { GatewayError } from "../_shared/nightly/http.ts";
import type { GatewayLog } from "../_shared/nightly/log.ts";
import { sha256 } from "../_shared/nightly/tokens.ts";
import type { AccountLabels } from "../_shared/nightly-v2/account-labels.ts";
import { type EntitlementAdapter, Entitlements } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import type { WebsiteAuthenticator } from "../_shared/nightly-v2/website-auth.ts";
import {
    body,
    installerRequest as gatewayInstallerRequest,
    noLog,
    NOW,
    rows,
    singleConnectionDatabase,
    WEBSITE_KEY,
    websiteRequest as gatewayWebsiteRequest,
} from "../nightly-gateway/test-harness.ts";

// Shared fixtures for the nightly-gateway-v2 tests: scripted sign-in, labels and funding over the real migrations in PGlite,
// and one-line installer and website steps.

export const SUPPORTER = "11111111-1111-4111-8111-111111111111";
export const FRIEND = "22222222-2222-4222-8222-222222222222";
export const STRANGER = "33333333-3333-4333-8333-333333333333";
export const SPONSOR_CODE = "ABCD-EFGH-JKLM";

const FUNCTION_NAME = "nightly-gateway-v2";
const V2_TABLES = ["download_sessions", "device_sessions", "sponsorships", "sponsor_codes"];

/** Empties every v2 table between tests. */
export async function clearV2Tables(database: PGlite): Promise<void> {
    await database.exec(`truncate ${V2_TABLES.map((table) => `nightly_gateway_v2.${table}`).join(", ")} cascade`);
}

/** Reads one v2 table whole, in a stable order. */
export async function tableRows<T = Record<string, unknown>>(database: PGlite, table: string, columns = "*"): Promise<T[]> {
    return rows<T>(database, `select ${columns} from nightly_gateway_v2.${table} order by created_at`);
}

/** A concurrent request, as a step run once in the middle of the request under test. */
type ConcurrentStep = () => Promise<unknown>;

/** What the outside world does during a test: who is funded, the time, and requests that run at the same time. */
export type V2Script = {
    /** Accounts the scripted funding source qualifies; tests remove a sponsor to model a lapse. */
    funded: Set<string>;
    /** Accounts whose funding source can't be read. */
    unreadable?: Set<string>;
    /** Epoch seconds, NOW unless a test moves it. */
    now?: number;
    /** Runs once, while the next funding check is under way. */
    duringFundingCheck?: ConcurrentStep;
    /** Runs once, after the next transaction's preceding reads and before it begins. */
    beforeTransaction?: ConcurrentStep;
    /** Replaces the scripted sign-in, whose bearer token is the account id itself. */
    authenticate?: WebsiteAuthenticator;
    /** Receives the gateway's log events; discarded unless a test reads them. */
    log?: GatewayLog;
};

/** Signs in any account whose bearer token is its own id. */
const scriptedSignIn: WebsiteAuthenticator = async (authorization) => {
    const accountId = authorization?.match(/^Bearer ([0-9a-f-]{36})$/u)?.[1];
    if (accountId === undefined) throw new GatewayError(401, "authorization_expired");
    return accountId;
};

/** Labels where only FRIEND has a name. */
const scriptedLabels: AccountLabels = async (ids) => new Map(ids.map((id) => [id, id === FRIEND ? "Friend" : null]));

/** Runs a script's concurrent step once: it is cleared first, so requests it makes do not trigger it again. */
async function runOnce(script: V2Script, point: "duringFundingCheck" | "beforeTransaction"): Promise<void> {
    const step = script[point];
    delete script[point];
    await step?.();
}

/** A funding source answering from the script. */
function scriptedFunding(script: V2Script): EntitlementAdapter {
    return {
        name: "scripted",
        check: async (accountId) => {
            await runOnce(script, "duringFundingCheck");
            if (script.unreadable?.has(accountId)) throw new Error("source_down");
            return script.funded.has(accountId) ? "funded" : "unfunded";
        },
    };
}

/** The production database wrapper over PGlite, running the script's step before a transaction begins. */
function scriptedDatabase(database: PGlite, script: V2Script): GatewayDatabase {
    const gatewayDatabase = singleConnectionDatabase(database);
    return {
        query: (sql, values) => gatewayDatabase.query(sql, values),
        transaction: async (work) => {
            await runOnce(script, "beforeTransaction");
            return gatewayDatabase.transaction(work);
        },
    };
}

/** An installer call as the Worker forwards it. */
export function installerRequest(path: string, form = ""): Request {
    return gatewayInstallerRequest(path, form, FUNCTION_NAME);
}

/** A website call for a signed-in account (or none), with the website key unless told otherwise. */
export function websiteRequest(path: string, payload: unknown, accountId: string | null, key: string | null = WEBSITE_KEY): Request {
    const request = gatewayWebsiteRequest(path, payload, key, FUNCTION_NAME);
    if (accountId !== null) request.headers.set("authorization", `Bearer ${accountId}`);
    return request;
}

/** A route's status and decoded JSON body. */
export type Reply = { status: number; body: Record<string, unknown> };
/** The codes a started installer holds; `id` appears once the device is parked for an account. */
export type StartedDevice = { deviceCode: string; userCode: string };
export type ParkedDevice = StartedDevice & { id: string };

/** The v2 handler over a script, plus one-line steps for the installer and for signed-in website accounts. */
export function v2Gateway(database: PGlite, script: V2Script) {
    const handler = createNightlyGatewayV2Handler({
        websiteKey: WEBSITE_KEY,
        database: scriptedDatabase(database, script),
        authenticate: script.authenticate ?? scriptedSignIn,
        accountLabels: scriptedLabels,
        entitlements: new Entitlements([scriptedFunding(script)], noLog),
        clock: () => (script.now ?? NOW) * 1000,
        log: script.log ?? noLog,
    });
    // Sends a request and decodes its reply.
    const send = async (request: Request): Promise<Reply> => {
        const response = await handler(request);
        return { status: response.status, body: await body(response) };
    };
    // Calls a website route as a signed-in account.
    const website = (accountId: string, path: string, payload: unknown = {}) => send(websiteRequest(path, payload, accountId));
    // Starts an installer device session.
    const startDevice = async (): Promise<StartedDevice> => {
        const started = await send(installerRequest("/v2/device/sessions", "client=installer"));
        assert.equal(started.status, 201);
        return { deviceCode: started.body.device_code as string, userCode: started.body.user_code as string };
    };
    // Signs an account in on the website for a device's user code.
    const approve = (accountId: string, device: StartedDevice) => website(accountId, "/v2/device/approve", { user_code: device.userCode });
    return {
        handler, send, website, startDevice, approve,
        /** Starts a device and has an unfunded account sign in for it, so it waits for a sponsor code. */
        parkDevice: async (accountId: string): Promise<ParkedDevice> => {
            const device = await startDevice();
            const parked = await approve(accountId, device);
            assert.equal(parked.body.outcome, "needs-sponsor");
            return { ...device, id: parked.body.device_id as string };
        },
        /** Redeems a sponsor code for a parked device. */
        claim: (accountId: string, device: ParkedDevice, sponsorCode = SPONSOR_CODE) =>
            website(accountId, "/v2/sponsorship/claim", { device_id: device.id, sponsor_code: sponsorCode }),
        /** Polls the installer's token route once. */
        poll: (device: StartedDevice) => send(installerRequest("/v2/device/token", `device_code=${device.deviceCode}`)),
    };
}

/** Seeds a sponsor's current code. */
export async function seedSponsorCode(database: PGlite, sponsorId: string, code = SPONSOR_CODE): Promise<void> {
    await database.query("insert into nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) values ($1, $2, $3)",
        [sponsorId, await sha256(code), NOW - 10]);
}

/** Seeds one seat. */
export async function seedSeat(database: PGlite, sponsorId: string, friendId: string): Promise<void> {
    await database.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, $3)", [sponsorId, friendId, NOW - 5]);
}
