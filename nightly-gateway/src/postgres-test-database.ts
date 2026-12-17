import type { PGlite } from "@electric-sql/pglite";
import { createGatewayDatabase, pgliteClient } from "../../supabase/functions/nightly-gateway/test-harness.ts";
import { PostgresGatewayDatabase, type GatewayDatabase } from "./database";

// Test support: the real nightly_gateway schema in an in-process PostgreSQL, served through the Worker's own
// production database class so its BEGIN/COMMIT/ROLLBACK transactions run for real.

// Creates an in-memory PostgreSQL with every nightly_gateway migration applied, as production has them, plus the
// v2 download-session table the Worker also reads (a V2_CONTRACT.md stand-in until the v2 migration is on main).
export async function createWorkerSchemaDatabase(): Promise<PGlite> {
    const database = await createGatewayDatabase();
    await database.exec(`
        create schema if not exists nightly_gateway_v2;
        create table if not exists nightly_gateway_v2.download_sessions (token_hash text primary key, expires_at bigint not null);
    `);
    return database;
}

// Serves the Worker's GatewayDatabase over PGlite through the production PostgresGatewayDatabase, using the
// harness's PGlite adapter so both deployables' tests share one rowCount rule.
export function workerDatabase(database: PGlite): GatewayDatabase {
    return new PostgresGatewayDatabase(pgliteClient(database));
}
