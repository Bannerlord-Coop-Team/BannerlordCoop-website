import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { authorizeDownload } from "./downloads";
import { GatewayError } from "./http";
import { createWorkerSchemaDatabase, workerDatabase } from "./postgres-test-database";
import { nowSeconds, randomToken, sha256 } from "./primitives";

// V2 download tokens: the Worker accepts a live nightly_gateway_v2.download_sessions row after the v1 lookup.
// Rows are inserted with V2_CONTRACT.md's columns until the nightly-gateway-v2 migration lands on main; then issue
// them through the Edge Function's own insert, as download-contract.test.ts does for v1.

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
    await database.query(
        "insert into nightly_gateway_v2.download_sessions (token_hash, expires_at) values ($1, $2)",
        [await sha256(token), expiresAt],
    );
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
