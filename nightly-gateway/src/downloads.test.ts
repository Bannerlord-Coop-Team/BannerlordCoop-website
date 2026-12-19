import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { authorizeDownload } from "./downloads";
import { GatewayError } from "./http";
import { createWorkerSchemaDatabase, workerDatabase } from "./postgres-test-database";
import { nowSeconds, randomToken, sha256 } from "./primitives";
import { insertDownloadSession } from "../../supabase/functions/_shared/nightly-v2/seats.ts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
/** How many v2 device sessions this file has seeded, so each gets its own user code. */
let issued = 0;

// V2 download tokens: the Worker accepts a live nightly_gateway_v2.download_sessions row after the v1 lookup.
// Rows go through the v2 Edge Function's own insert, so the two deployables share one table contract.

let database: PGlite;

before(async () => {
    database = await createWorkerSchemaDatabase();
});

after(async () => {
    await database.close();
});

// Stores a v2 download session for a fresh token, as the v2 Edge Function would, and returns the token.
async function issueV2DownloadSession(expiresAt: number): Promise<string> {
    const token = randomToken(32);
    const createdAt = expiresAt - 3600;
    const deviceId = crypto.randomUUID();
    await database.query(
        `insert into nightly_gateway_v2.device_sessions
            (id, device_secret_hash, user_code, status, account_id, sponsor_account_id, created_at, expires_at)
         values ($1, $2, $3, 'consumed', $4, $4, $5, $6)`,
        [deviceId, await sha256(deviceId), `ABCD-${"EFGHJ"[issued++]!.repeat(4)}`, ACCOUNT, createdAt, createdAt + 600],
    );
    await insertDownloadSession(workerDatabase(database), {
        tokenHash: await sha256(token), deviceId, accountId: ACCOUNT, sponsorId: ACCOUNT, createdAt, expiresAt,
    });
    return token;
}

// Builds an installer manifest request carrying the download token as its bearer.
function bearerRequest(token: string): Request {
    return new Request("https://nightly.bannerlordcoop.com/v1/manifests/release", { headers: { authorization: `Bearer ${token}` } });
}

// Tells whether a rejection is the Worker's 401 for a missing or lapsed download session.
function isAuthorizationExpired(error: unknown): boolean {
    return error instanceof GatewayError && error.status === 401 && error.code === "authorization_expired";
}

test("a live v2 download session authorizes nightly downloads", async () => {
    const token = await issueV2DownloadSession(nowSeconds() + 3600);

    assert.deepEqual(await authorizeDownload(bearerRequest(token), workerDatabase(database)), { kind: "nightly" });
});

test("an expired v2 download session is an expired authorization", async () => {
    const token = await issueV2DownloadSession(nowSeconds() - 1);

    await assert.rejects(authorizeDownload(bearerRequest(token), workerDatabase(database)), isAuthorizationExpired);
});

test("a token with a v1 download session is decided by v1 alone, without a v2 lookup", async () => {
    const token = randomToken(32);
    const queries: string[] = [];
    const v1Only = {
        async query<T>(sql: string) {
            queries.push(sql);
            const rows = sql.includes("FROM nightly_gateway.download_sessions") ? [{ expires_at: nowSeconds() - 1 }] : [];
            return { rows: rows as T[], rowCount: rows.length };
        },
    };
    await assert.rejects(authorizeDownload(bearerRequest(token), v1Only), isAuthorizationExpired);
    assert.equal(queries.some((sql) => sql.includes("nightly_gateway_v2")), false);
});
