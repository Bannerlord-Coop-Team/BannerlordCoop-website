// Only the disposable PostgreSQL service in Verify. No deployed database URL or credentials.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { claimSeat } from "../supabase/functions/_shared/nightly/claims.ts";
import { type GatewayQueries, pooledGatewayDatabase } from "../supabase/functions/_shared/nightly/database.ts";
import { type Access, eligible, requireProof } from "../supabase/functions/_shared/nightly/eligibility.ts";
import { rotateCode } from "../supabase/functions/_shared/nightly/grants.ts";
import { lockSubjects, seats, subjects } from "../supabase/functions/_shared/nightly/sponsor-pool.ts";
import { cryptoRandomBytes, randomSponsorCode, sha256 } from "../supabase/functions/_shared/nightly/tokens.ts";
import { withdrawSeat, withdrawSponsor } from "../supabase/functions/_shared/nightly/withdrawals.ts";
import { issueUnderProof } from "../supabase/functions/_shared/nightly-v2/seats.ts";

test("nightly cutover on separate PostgreSQL connections", { timeout: 60_000 }, async (t) => {
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    const pool = new pg.Pool({ host: "127.0.0.1", port: 55432, user: "postgres", database: "nightly_fixture", max: 8 });
    t.after(() => pool.end());
    const db = pooledGatewayDatabase(pool);
    const access: Access = { db, now: () => 1000, softRetirement: true, checkWebsite: async () => "funded", checkDiscord: async () => "funded" };
    const migration = (name: string) => readFile(`supabase/migrations/${name}.sql`, "utf8");
    const blocked = async (count = 1) => {
        const end = Date.now() + 3000;
        do {
            const waiting = await pool.query("select 1 from pg_stat_activity where datname=current_database() and cardinality(pg_blocking_pids(pid)) > 0");
            if (waiting.rowCount === count) return;
            await delay(10);
        } while (Date.now() < end);
        assert.fail("expected requests to wait on PostgreSQL locks");
    };
    await pool.query("create role anon; create role authenticated; create schema auth; create table auth.identities(user_id uuid, provider text, provider_id text)");
    for (const file of ["202608260004_create_nightly_gateway_schema", "202608260005_enforce_nightly_sponsorship_limit",
        "20261115090000_nightly_gateway_retire_refresh_tokens", "20261116000000_nightly_gateway_fix_pin_server_file_check",
        "20261217035421_nightly_gateway_v2"]) await pool.query(await migration(file));
    const upgrade = await migration("20261225061000_nightly_gateway_sponsor_reservations");
    await t.test("a live claim can check its grant before the migration times out and rolls back atomically", async () => {
        const ddl = await pool.connect();
        try {
            await db.transaction(async (tx) => {
                await tx.query("lock table nightly_gateway.sponsorships in row exclusive mode");
                const failure = assert.rejects(ddl.query(upgrade), { code: "55P03" });
                await blocked();
                await tx.query("select 1 from nightly_gateway.supporter_grants for key share");
                await failure;
            });
            await ddl.query("rollback");
            assert.equal((await ddl.query("select to_regclass('nightly_gateway_v2.device_proofs') as name")).rows[0].name, null);
        } finally { ddl.release(true); }
    });
    await pool.query(upgrade);
    const discord = "7".repeat(18), website = randomUUID(), other = randomUUID();
    const old = randomSponsorCode(cryptoRandomBytes), current = randomSponsorCode(cryptoRandomBytes);
    const owner = await subjects(db, website);
    const claim = (actor: string, code: string, device = randomUUID()) => claimSeat(access, device, actor, code, async () => {});
    const reset = async () => {
        await pool.query("truncate nightly_gateway.supporter_grants, nightly_gateway_v2.sponsor_codes, nightly_gateway_v2.sponsorships, auth.identities cascade");
        await pool.query("insert into nightly_gateway.supporter_grants (supporter_discord_user_id,sponsor_code_hash,updated_at) values ($1,$2,1)", [discord, await sha256(old)]);
        await pool.query("insert into nightly_gateway_v2.sponsor_codes values ($1,$2,1)", [website, await sha256(current)]);
    };
    // Hold the first writer through the other request's lock attempt, then inspect the outcome after commit.
    const race = async (first: (tx: GatewayQueries) => Promise<void>, ...others: (() => Promise<void>)[]) => {
        let pending!: Promise<PromiseSettledResult<void>[]>;
        await db.transaction(async (tx) => {
            await first(tx);
            const requests = [];
            for (const start of others) requests.push(start());
            pending = Promise.allSettled(requests);
            await blocked(others.length);
        });
        return (await pending).map((r) => r.status === "fulfilled" ? "ok" : r.reason.code).sort();
    };
    await t.test("linked v1 and v2 claims share the tenth place and competing sponsors cannot take the same friend", async () => {
        await reset();
        await pool.query("insert into auth.identities values ($1,'discord',$2)", [website, discord]);
        await pool.query("insert into nightly_gateway.sponsorships select $1, repeat('8',16)||n, 1 from generate_series(1,9) n", [discord]);
        const linked = await subjects(db, website);
        assert.deepEqual(await race((tx) => lockSubjects(tx, linked), () => claim("9".repeat(18), old), () => claim(other, current)), ["ok", "seats_full"]);
        assert.equal((await seats(db, linked, "sponsor")).length, 10);
        await reset();
        assert.deepEqual(await race(async (tx) => lockSubjects(tx, await subjects(tx, other)), () => claim(other, old), () => claim(other, current)), ["already_sponsored", "ok"]);
    });
    await t.test("rotation before a claim rejects it, rotation after admission preserves the seat", async () => {
        await reset();
        const rotate = async (tx: GatewayQueries) => {
            await lockSubjects(tx, owner);
            await rotateCode(tx, owner, await sha256(randomSponsorCode(cryptoRandomBytes)), 1000);
        };
        assert.deepEqual(await race(rotate, () => claim(other, current)), ["invalid_sponsor_code"]);
        await reset();
        let pending!: Promise<void>;
        await claimSeat(access, randomUUID(), other, current, async () => {
            pending = db.transaction(rotate);
            await blocked();
        });
        await pending;
        assert.equal((await seats(db, owner, "sponsor")).length, 1);
    });
    await t.test("the final payment recheck protects unchanged rights when funding resumes", async () => {
        await reset();
        await claim(other, current);
        const checks: boolean[] = [];
        const renewed: Access = { ...access, checkWebsite: async (account, tx) => {
            assert.equal(account, website);
            checks.push(!!tx);
            return tx ? "funded" : "unfunded";
        } };
        await assert.rejects(eligible(renewed, owner), { status: 503 });
        assert.deepEqual(checks, [false, true]);
        assert.equal((await seats(db, owner, "sponsor")).length, 1);
        assert.equal((await pool.query("select 1 from nightly_gateway_v2.sponsor_codes where revoked_at is null")).rowCount, 1);
    });
    await t.test("a delayed negative check cannot withdraw an intervening claim", async () => {
        await reset();
        let stale = true;
        const late: Access = { ...access, checkWebsite: async () => {
            if (!stale) return "funded";
            stale = false;
            await claim(other, current);
            return "unfunded";
        } };
        await assert.rejects(eligible(late, owner), { status: 503 });
        assert.equal((await seats(db, owner, "sponsor")).length, 1);
    });
    await t.test("old withdrawal cannot delete a new Discord-backed claim under its private UUID", async () => {
        await reset();
        await claim(other, old);
        await assert.rejects(pool.query(`delete from nightly_gateway_v2.sponsorships where supporter_account_id =
            (select subject_id from nightly_gateway_v2.discord_subjects where discord_id=$1)`, [discord]), { code: "55000" });
        assert.equal((await seats(db, await subjects(db, discord), "sponsor")).length, 1);
    });
    for (const all of [false, true]) for (const issueFirst of [false, true]) {
        await t.test(`${all ? "withdrawal" : "removal"} against poll, issue first = ${issueFirst}`, async () => {
            await reset();
            const actor = "6".repeat(18), device = randomUUID(), hash = await sha256(randomUUID());
            await claim(actor, current, device);
            const member = await subjects(db, actor), proof = (await seats(db, member, "friend"))[0]!;
            const issue = async (tx: GatewayQueries) => {
                await requireProof(tx, { owner, member, proof });
                await issueUnderProof(tx, { owner, member, proof }, device, hash, 1000, 4600);
            };
            const remove = async (tx: GatewayQueries) => {
                await lockSubjects(tx, owner);
                if (all) await withdrawSponsor(tx, owner, 1001);
                else await withdrawSeat(tx, proof, 1001);
            };
            assert.deepEqual(await race(issueFirst ? issue : remove, () => db.transaction(issueFirst ? remove : issue)), [issueFirst ? "ok" : "funding_required"]);
            assert.equal((await pool.query("select 1 from nightly_gateway_v2.download_sessions where token_hash=$1 and expires_at>=1001", [hash])).rowCount, 0);
        });
    }
});
