// Run only after nightly-postgres.ts has prepared the disposable Verify service.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { promisify } from "node:util";
import pg from "pg";
import * as original from "../.saved-v1/supabase/functions/nightly-gateway/test-harness.ts";
import { createGateway as oldWorker } from "../.saved-v1/nightly-gateway/src/index.ts";
import { createGateway } from "../nightly-gateway/src/index.ts";
import { requireNightlyDownloadSession } from "../nightly-gateway/src/downloads.ts";
import { CANONICAL_GATEWAY_ORIGIN, PUBLIC_MANUAL_SERVER_ORIGIN } from "../nightly-gateway/src/origins.ts";
import * as legacy from "../supabase/functions/nightly-gateway/test-harness.ts";
import { FRIEND, FUNCTION_URL, SPONSOR, v2Gateway } from "../supabase/functions/nightly-gateway-v2/test-harness.ts";
import { cryptoRandomBytes, randomSponsorCode } from "../supabase/functions/_shared/nightly/tokens.ts";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const db = new pg.Client({ host: "127.0.0.1", port: 55432, database: "nightly_fixture", user: "postgres" });
await db.connect();
// Use the same scripted identity providers as the contract tests over one real PostgreSQL connection.
const fixture = {
    exec: (sql) => db.query(sql),
    query: async (sql, values) => {
        const { rows, rowCount } = await db.query(sql, values);
        return { rows, affectedRows: rowCount };
    },
};
const file = (name) => readFileSync(readFileSync(".saved-v1/fixture", "utf8") + "/" + name);
const legacyCode = randomSponsorCode(cryptoRandomBytes);
async function exercise(stage, hasSeat) {
    const baseline = stage === "original", website = stage === "website";
    const websiteCode = stage === "discord-with-website-code";
    const crossOrigin = !hasSeat && (website || websiteCode);
    const modern = await v2Gateway(fixture, crossOrigin);
    modern.script.now = Math.floor(Date.now() / 1000);
    const code = websiteCode ? await modern.newCode() : legacyCode;
    assert.equal(typeof code, "string");
    if (!websiteCode) {
        modern.script.funded.add(legacy.SPONSOR);
        await legacy.seedGrant(fixture, legacy.SPONSOR, code);
        if (hasSeat) await legacy.seedSeat(fixture, legacy.SPONSOR, legacy.FRIEND);
        // Cross-origin claims must work without a link or an existing seat.
        if (!crossOrigin) await db.query("insert into auth.identities values ($1,'discord',$2)", [FRIEND, legacy.FRIEND]);
    }
    const v1 = baseline ? original : legacy;
    const discord = v1.discordScript({
        bot: { [legacy.SPONSOR]: { roles: [legacy.PATREON_ROLE] } },
        memberFailure: websiteCode ? () => Response.json({ code: 10004 }, { status: 404 }) : undefined,
        websiteFunding: async (id) => websiteCode && id === SPONSOR ? "funded" : "unfunded",
    });
    const { handler } = v1.gatewayHandler(fixture, discord, Date.now, crossOrigin);
    const worker = (baseline ? oldWorker : createGateway)({
        fetch: (url, init) => (url.startsWith(FUNCTION_URL) ? modern.handler : handler)(new Request(url, init)),
        log: legacy.noLog, openDatabase: async () => db,
    });
    const env = {
        NIGHTLY_DEVICE_FLOW: website ? "website" : "discord", LEGACY_R2_ORIGIN: PUBLIC_MANUAL_SERVER_ORIGIN,
        NIGHTLY_V2_FUNCTION_URL: FUNCTION_URL, NIGHTLY_FUNCTION_URL: FUNCTION_URL.replace(/-v2$/, ""),
        RELEASES: { get: async () => {
            const body = file("client.7z");
            return { body, size: body.length, httpEtag: '"fixture"', writeHttpMetadata: legacy.noLog };
        } },
    };
    const post = async (path, data) => legacy.body(await handler(v1.websiteRequest(path, data)));
    async function approve(redirect) {
        const params = new URL(redirect.headers.get("location")).searchParams;
        assert.equal(params.get("v"), website ? "2" : null);
        const userCode = params.get("code");
        let result;
        if (website) {
            result = (await modern.approve(FRIEND, { userCode })).body;
        } else {
            const start = await post("/oauth/start", { purpose: "device", user_code: userCode });
            const state = new URL(start.authorize_url).searchParams.get("state");
            result = await post("/oauth/complete", { state, code: "friend" });
        }
        if (!hasSeat) {
            assert.equal(result.outcome, "needs-sponsor");
            result = website ? (await modern.claim(FRIEND, result.device_id, code)).body
                : await post("/sponsorship/claim", { device_id: result.device_id, sponsor_code: code });
        }
        assert.equal(result.outcome, "sponsored-approved");
    }
    let approved = false, downloaded = false;
    const server = createServer({ key: readFileSync(".saved-v1/key.pem"), cert: readFileSync(".saved-v1/cert.pem") }, async (req, res) => {
        try {
            let body = "";
            for await (const chunk of req) body += chunk;
            const request = new Request(CANONICAL_GATEWAY_ORIGIN + req.url, { method: req.method, headers: req.headers, body: body || undefined });
            if (req.url === "/v1/manifests/release") {
                await requireNightlyDownloadSession(request, db);
                return res.end(JSON.stringify(JSON.parse(file("http.json")).manifest));
            }
            const response = await worker.fetch(request, env);
            if (req.url.startsWith("/activate?")) {
                await approve(response);
                approved = true;
                return res.end();
            }
            if (req.url.startsWith("/v1/artifacts/") && response.ok) downloaded = true;
            res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
            console.error(req.method, req.url.split("?")[0], error.name);
            res.writeHead(500).end();
        }
    });
    server.listen(8443, "127.0.0.1");
    await once(server, "listening");
    try {
        const env = { ...process.env, COOP_TEST_INSTALLER: ".saved-v1/nightly-gateway/public/install-linux.sh" };
        // Never print installer output or activation links, including on failure.
        await promisify(execFile)("python3", ["tests/saved_nightly.py"], { env }).catch(() => {
            throw new Error(`Saved installer failed (${stage}, seat=${hasSeat}, approved=${approved}, downloaded=${downloaded})`);
        });
        assert.ok(approved && downloaded);
        if (websiteCode) assert.ok(discord.calls.some(({ url }) => url.endsWith(`/members/${legacy.FRIEND}`)));
        if (crossOrigin) {
            const pair = websiteCode ? [SPONSOR, legacy.FRIEND] : [legacy.SPONSOR, FRIEND];
            const issued = await db.query(`select 1 from nightly_gateway_v2.device_proofs p
                join nightly_gateway_v2.sponsorships s using (claim_id)
                join nightly_gateway_v2.download_sessions d on d.token_hash = p.token_hash
                where p.sponsor = $1 and p.friend = $2 and s.revoked_at is null`, pair);
            assert.equal(issued.rowCount, 1);
        }
        console.log(stage, hasSeat ? "existing seat" : "existing code", "installed");
    } finally { server.close(); }
}
try {
    for (const stage of ["original", "discord", "website", "rollback"]) {
        for (const seat of [true, false]) await exercise(stage, seat);
    }
    await exercise("discord-with-website-code", false);
} finally { await db.end(); }
