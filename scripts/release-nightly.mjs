import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const project = "wfvqnijwuyqjibhlcrhz";
const name = "nightly_gateway_sponsor_reservations";
const file = "20261225061000_" + name + ".sql";
const digest = "4280b9807f57420916ff0e9f0e5ab80d3d77736558f7789362b07b35e97292ce";
const inventory = `select
  (select count(*)::int from nightly_gateway.sponsorships) discord_seats,
  (select count(*)::int from nightly_gateway.supporter_grants where sponsor_code_hash is not null) discord_codes,
  (select count(*)::int from nightly_gateway_v2.sponsorships) website_seats,
  (select count(*)::int from nightly_gateway_v2.sponsor_codes) website_codes,
  (select count(*)::int from supabase_migrations.schema_migrations where name='${name}') ledger,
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

export async function migrate(request, query, apply, print) {
    async function check(expected) {
        const [r] = await request("/database/query/read-only", { query: inventory });
        const counts = [r.discord_seats, r.discord_codes, r.website_seats, r.website_codes];
        const schema = [r.ledger, r.markers, r.guards, r.guard_fn, r.subjects, r.proofs];
        assert.ok([...counts, ...schema].every((n) => Number.isSafeInteger(n) && n >= 0));
        print("Discord seats/codes, website seats/codes", ...counts);
        print("Ledger, columns, guards, guard function, subjects, proofs", ...schema);
        assert.deepEqual(schema, expected);
        return counts;
    }
    const before = await check([0, 0, 0, 0, 0, 0]);
    if (!apply) return;
    // Exactly one POST. Even on timeout or an ambiguous response, observe the result and fail closed.
    let acknowledged = false;
    try {
        const reply = await request("/database/migrations", { name, query });
        acknowledged = reply?.constructor === Object && !reply.error;
    } finally {
        assert.deepEqual(await check([1, 6, 4, 1, 1, 1]), before);
    }
    assert.ok(acknowledged);
}

function run(program, ...args) {
    return execFileSync(program, args, { stdio: "pipe" });
}

export async function release(env, request = api, exec = run, print = console.log) {
    assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(env.GITHUB_REF, "refs/heads/main");
    assert.match(env.APPROVED_SHA, /^[a-f0-9]{40}$/);
    assert.equal(env.APPROVED_SHA, env.GITHUB_SHA);
    assert.ok(["true", "false"].includes(env.DRY_RUN));
    const apply = env.DRY_RUN === "false";
    assert.equal((await request("")).id, project);
    if (env.ACTION === "migrate") {
        if (apply) assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
        const sql = exec("git", "cat-file", "blob", env.GITHUB_SHA + ":supabase/migrations/" + file);
        assert.equal(createHash("sha256").update(sql).digest("hex"), digest);
        print(file);
        await migrate(request, sql.toString("utf8"), apply, print);
    } else if (env.ACTION === "deploy") {
        const names = ["nightly-gateway", "nightly-gateway-v2"];
        if (apply) {
            for (const slug of names) exec("supabase", "functions", "deploy", slug, "--project-ref", project, "--use-api");
        }
        for (const slug of names) {
            const fn = await request("/functions/" + slug);
            assert.ok(fn.status === "ACTIVE" && fn.verify_jwt === false && Number.isSafeInteger(fn.version));
            print(slug, fn.version);
        }
    } else {
        assert.equal(env.ACTION, "retirement");
        assert.ok(["enabled", "paused"].includes(env.RETIREMENT));
        if (apply) exec("supabase", "secrets", "set", "NIGHTLY_SOFT_RETIREMENT=" + env.RETIREMENT, "--project-ref", project);
    }
}

// Neither API bodies nor CLI output are safe for release logs.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    release(process.env).catch(() => { process.exitCode = 1; });
}
