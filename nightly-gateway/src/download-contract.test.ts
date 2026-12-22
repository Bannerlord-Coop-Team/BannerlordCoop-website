import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { insertDownloadSession } from "../../supabase/functions/_shared/nightly/downloads.ts";
import { DOWNLOAD_SESSION_SECONDS } from "../../supabase/functions/_shared/nightly/policy.ts";
import { cryptoRandomBytes, randomToken, sha256 } from "../../supabase/functions/_shared/nightly/tokens.ts";
import { insertDownloadSession as insertV2DownloadSession } from "../../supabase/functions/_shared/nightly-v2/downloads.ts";
import {
    FRIEND,
    SPONSOR,
    seedDevice,
    seedGrant,
    singleConnectionDatabase,
} from "../../supabase/functions/nightly-gateway/test-harness.ts";
import { authorizeDownload } from "./downloads";
import { GatewayError } from "./http";
import { createWorkerSchemaDatabase, workerDatabase } from "./postgres-test-database";

// The download-session handoff: each Edge Function writes its schema's download_sessions (nightly_gateway for v1,
// nightly_gateway_v2 for v2) and the Worker reads both. Both sides run their real code against the real migrations, so a
// drift in token format, hashing or columns fails here.

const ACCOUNT = "11111111-1111-4111-8111-111111111111";

let database: PGlite;

before(async () => {
    database = await createWorkerSchemaDatabase();
    await seedGrant(database, SPONSOR);
});

after(async () => {
    await database.close();
});

// Issues a download session exactly as the v1 Edge Function does: its token generator, its hash, its insert.
// Each session needs its own device session, named by a one-letter suffix.
async function issueV1DownloadSession(suffix: string, createdAt: number, expiresAt: number): Promise<string> {
    const device = await seedDevice(database, { suffix, status: "consumed", discordUserId: FRIEND, sponsorId: SPONSOR });
    const accessToken = randomToken(cryptoRandomBytes);
    await insertDownloadSession(singleConnectionDatabase(database), {
        tokenHash: await sha256(accessToken),
        deviceId: device.id,
        userId: FRIEND,
        sponsorId: SPONSOR,
        createdAt,
        expiresAt,
    });
    return accessToken;
}

// Issues a download session exactly as the v2 Edge Function does, over a device session of its own.
async function issueV2DownloadSession(suffix: string, createdAt: number, expiresAt: number): Promise<string> {
    const [accessToken, deviceId] = [randomToken(cryptoRandomBytes), crypto.randomUUID()];
    await database.query(
        `insert into nightly_gateway_v2.device_sessions
            (id, device_secret_hash, user_code, status, account_id, sponsor_account_id, created_at, expires_at)
         values ($1, $2, $3, 'consumed', $4, $4, $5, $6)`,
        [deviceId, await sha256(deviceId), `ABCD-EFG${suffix}`, ACCOUNT, createdAt, expiresAt],
    );
    await insertV2DownloadSession(singleConnectionDatabase(database), {
        tokenHash: await sha256(accessToken), deviceId, accountId: ACCOUNT, sponsorId: ACCOUNT, createdAt, expiresAt,
    });
    return accessToken;
}

const ISSUERS = [["v1", issueV1DownloadSession], ["v2", issueV2DownloadSession]] as const;

// Builds an installer manifest request carrying the download token as its bearer.
function bearerRequest(token: string): Request {
    return new Request("https://nightly.bannerlordcoop.com/v1/manifests/client", {
        headers: { authorization: `Bearer ${token}` },
    });
}

// Tells whether a rejection is the Worker's 401 for a missing or lapsed download session.
function isAuthorizationExpired(error: unknown): boolean {
    return error instanceof GatewayError && error.status === 401 && error.code === "authorization_expired";
}

// The Worker reads download sessions on the wall clock, so the Edge rows are issued relative to it.
function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

for (const [version, issueDownloadSession] of ISSUERS) {
    test(`a download session the ${version} Edge Function issues authorizes the Worker's nightly downloads`, async () => {
        const now = nowSeconds();
        const token = await issueDownloadSession("A", now, now + DOWNLOAD_SESSION_SECONDS);

        assert.deepEqual(await authorizeDownload(bearerRequest(token), workerDatabase(database)), { kind: "nightly" });
    });

    test(`an expired ${version} Edge download session is an expired authorization`, async () => {
        const now = nowSeconds();
        const token = await issueDownloadSession("B", now - 2 * DOWNLOAD_SESSION_SECONDS, now - DOWNLOAD_SESSION_SECONDS);

        await assert.rejects(authorizeDownload(bearerRequest(token), workerDatabase(database)), isAuthorizationExpired);
    });
}

test("a token no Edge Function issued is an expired authorization", async () => {
    const unknown = randomToken(cryptoRandomBytes);

    await assert.rejects(authorizeDownload(bearerRequest(unknown), workerDatabase(database)), isAuthorizationExpired);
});
