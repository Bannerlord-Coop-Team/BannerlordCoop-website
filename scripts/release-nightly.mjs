import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { auditEdgeFunctions } from "./audit-edge-functions.mjs";
import { PROJECT_REF as project, auditedFunctions, sources } from "./deploy-hosting-functions.mjs";
import { pathToFileURL } from "node:url";

const names = ["nightly-gateway", "nightly-gateway-v2"];
const setting = "NIGHTLY_SOFT_RETIREMENT";
const inventory = `select
  (select count(*)::int from nightly_gateway.sponsorships) discord_seats,
  (select count(*)::int from nightly_gateway.supporter_grants where sponsor_code_hash is not null) discord_codes,
  (select count(*)::int from nightly_gateway_v2.sponsorships) website_seats,
  (select count(*)::int from nightly_gateway_v2.sponsor_codes) website_codes,
  (select count(*)::int from supabase_migrations.schema_migrations where version='20261225080000' and name='nightly_gateway_sponsor_reservations') ledger,
  (select count(*)::int from information_schema.columns where (table_schema, table_name, column_name) in (
      ('nightly_gateway','supporter_grants','code_retired_at'), ('nightly_gateway','supporter_grants','revoked_at'),
      ('nightly_gateway','sponsorships','revoked_at'), ('nightly_gateway_v2','sponsorships','revoked_at'),
      ('nightly_gateway_v2','sponsorships','claim_id'), ('nightly_gateway_v2','sponsor_codes','revoked_at'))) markers,
  (select count(*)::int from pg_catalog.pg_trigger where (tgrelid,tgname) in (
      ('nightly_gateway.supporter_grants'::regclass,'keep_discord_grants'), ('nightly_gateway.sponsorships'::regclass,'keep_discord_seats'),
      ('nightly_gateway_v2.sponsorships'::regclass,'keep_website_seats'), ('nightly_gateway_v2.sponsor_codes'::regclass,'keep_website_codes'))
      and tgtype=11 and tgenabled in ('O','A') and tgfoid=to_regprocedure('nightly_gateway_v2.require_sponsor_retirement()')) guards,
  (to_regprocedure('nightly_gateway_v2.require_sponsor_retirement()') is not null)::int guard_fn,
  (to_regclass('nightly_gateway_v2.discord_subjects') is not null)::int subjects,
  (to_regclass('nightly_gateway_v2.device_proofs') is not null)::int proofs`;

async function api(path, payload) {
    const response = await fetch(`https://api.supabase.com/v1/projects/${project}${path}`, {
        method: payload ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: "Bearer " + process.env.SUPABASE_ACCESS_TOKEN, "Content-Type": "application/json" },
        body: payload && JSON.stringify(payload),
    });
    assert.ok(response.ok);
    const result = await response.json();
    assert.ok(result && !result.error);
    return result;
}

async function check(request, baseline, print) {
    assert.match(baseline, /^[1-9]\d*$/u);
    const [r] = await request("/database/query/read-only", { query: inventory });
    const counts = [r.discord_seats, r.discord_codes, r.website_seats, r.website_codes];
    const schema = [r.ledger, r.markers, r.guards, r.guard_fn, r.subjects, r.proofs];
    assert.ok([...counts, ...schema].every((n) => Number.isSafeInteger(n) && n >= 0));
    print("Discord seats/codes, website seats/codes", ...counts);
    print("Ledger, columns, guards, guard function, subjects, proofs", ...schema);
    assert.deepEqual(schema, [1, 6, 4, 1, 1, 1]);
    assert.ok(r.discord_seats >= Number(baseline));
}

async function verifySources() {
    await auditEdgeFunctions({
        projectRef: project, token: process.env.SUPABASE_ACCESS_TOKEN,
        policies: new Map(names.map((name) => [name, false])),
        expectedSources: async (name) => {
            const runtime = await sources(".", name, { audit: true });
            assert.ok(runtime.get(name + "/index.ts").includes(setting));
            return { runtime, all: await sources(".", name, { audit: true, includeTypes: true }) };
        },
        log: { log() {}, warn() {}, error() {} },
    });
}

function run(program, ...args) {
    execFileSync(program, args, { stdio: "pipe" });
}

export async function release(env, request = api, exec = run, verify = verifySources, print = console.log) {
    assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(env.GITHUB_REF, "refs/heads/main");
    assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
    assert.match(env.APPROVED_SHA, /^[a-f0-9]{40}$/);
    assert.equal(env.APPROVED_SHA, env.GITHUB_SHA);
    assert.ok(["true", "false"].includes(env.DRY_RUN));
    assert.ok(["check", "deploy", "retirement"].includes(env.ACTION));
    assert.equal((await request("")).id, project);
    const deploy = env.ACTION === "deploy";
    if (env.ACTION !== "retirement") await check(request, env.DISCORD_SEATS_BEFORE, print);
    if (env.ACTION === "check") return;
    if (!deploy) assert.ok(["enabled", "paused"].includes(env.RETIREMENT));

    const config = await auditedFunctions(".", readFileSync("supabase/config.toml", "utf8"));
    async function policies() {
        const functions = await request("/functions");
        for (const name of names) {
            assert.equal(config.get(name), false);
            const fn = functions.find((row) => row.slug === name);
            assert.ok(fn?.status === "ACTIVE" && fn.verify_jwt === false && Number.isSafeInteger(fn.version));
            print(name, fn.version);
        }
    }
    await policies();
    if (!deploy && env.RETIREMENT === "enabled") await verify();
    if (env.DRY_RUN === "true") return;
    try {
        if (deploy) {
            for (const slug of names) exec("supabase", "functions", "deploy", slug, "--project-ref", project, "--use-api");
        } else {
            exec("supabase", "secrets", "set", setting + "=" + env.RETIREMENT, "--project-ref", project);
        }
    } catch {
        // A CLI error can follow a committed write. Decide from readback without retrying.
    }
    const [, result] = await Promise.all([policies(), deploy ? verify() : request("/secrets")]);
    if (!deploy) {
        const digest = createHash("sha256").update(env.RETIREMENT).digest("hex");
        assert.ok(result.find((row) => row.name === setting)?.value === digest);
    }
}

// Neither API bodies nor CLI output are safe for release logs.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    release(process.env).catch(() => { process.exitCode = 1; });
}
