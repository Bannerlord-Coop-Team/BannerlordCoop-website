// @ts-nocheck -- Deno npm specifiers are validated by the Edge deployment.
import pg from "npm:pg@8.16.3";
import { createBotGuildMemberLookup } from "../_shared/nightly/discord.ts";
import { logToStderr } from "../_shared/nightly/log.ts";
import { createPostgresGatewayDatabase } from "../_shared/nightly/postgres-pool.ts";
import { createAccountLabels } from "../_shared/nightly-v2/account-labels.ts";
import { BoostyAdapter, DiscordRolesAdapter, Entitlements, PatreonAdapter } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import { createWebsiteAuthenticator } from "../_shared/nightly-v2/website-auth.ts";

// Edge Function: nightly-gateway-v2. Nightly access for website accounts with a funding source
// (nightly-gateway/V2_CONTRACT.md); v1's nightly-gateway keeps serving Discord sign-in beside it.

/** Reads a required secret, failing the boot when it is absent. */
function required(name) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}

const log = logToStderr;
// Wrapped rather than passed bare, so fetch is never called with a foreign `this` ("Illegal invocation").
const fetcher = (input, init) => fetch(input, init);
const database = createPostgresGatewayDatabase(pg, required("SUPABASE_DB_URL"), {
    applicationName: "bannerlordcoop-nightly-gateway-v2-edge",
    maxConnections: 4,
    idleTimeoutMs: 10_000,
    queryTimeoutMs: 5_000,
    log,
});

Deno.serve(createNightlyGatewayV2Handler({
    websiteKey: required("NIGHTLY_WEBSITE_KEY"),
    database,
    authenticate: createWebsiteAuthenticator({
        supabaseUrl: required("SUPABASE_URL"),
        serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
        fetch: fetcher,
    }),
    accountLabels: createAccountLabels(database),
    entitlements: new Entitlements([
        new PatreonAdapter(database),
        new BoostyAdapter(database),
        new DiscordRolesAdapter(database, createBotGuildMemberLookup(required("DISCORD_BOT_TOKEN"), fetcher)),
    ], log),
    log,
}));
