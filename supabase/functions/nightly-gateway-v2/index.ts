// @ts-nocheck -- Deno npm specifiers are validated by the Edge deployment.
import pg from "npm:pg@8.16.3";
import { logToStderr as log } from "../_shared/nightly/log.ts";
import { createPostgresGatewayDatabase } from "../_shared/nightly/postgres-pool.ts";
import { BoostyAdapter, DiscordRolesAdapter, Entitlements, PatreonAdapter } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";

// Edge Function: nightly-gateway-v2. Nightly access for funded website accounts (nightly-gateway/V2_CONTRACT.md),
// beside v1's nightly-gateway, which keeps serving Discord sign-in.

/** Reads a required secret, failing the boot when it is absent. */
function required(name) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}

// Wrapped rather than passed bare, so fetch is never called with a foreign `this` ("Illegal invocation").
const fetcher = (input, init) => fetch(input, init);
const database = createPostgresGatewayDatabase(pg, required("SUPABASE_DB_URL"), {
    applicationName: "bannerlordcoop-nightly-gateway-v2-edge",
    maxConnections: 4,
    idleTimeoutMs: 10_000,
    queryTimeoutMs: 5_000,
    log,
});

const discord = new DiscordRolesAdapter(database, required("DISCORD_BOT_TOKEN"), fetcher);
Deno.serve(createNightlyGatewayV2Handler({
    websiteKey: required("NIGHTLY_WEBSITE_KEY"),
    supabaseUrl: required("SUPABASE_URL"),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    fetch: fetcher,
    database,
    entitlements: new Entitlements([
        new PatreonAdapter(database),
        new BoostyAdapter(database),
        discord,
    ], log),
    discordEntitlements: new Entitlements([{ name: discord.name, check: (id) => discord.checkMember(id) }], log),
    log,
}));
