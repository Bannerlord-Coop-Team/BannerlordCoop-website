import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";

// What the agent suites share: the real migrations in PGlite, reached as PostgREST would, and an MCP client.

export const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const SESSIONS = {
    admin: "11111111-1111-4111-8111-111111111111", password: "22222222-2222-4222-8222-222222222222",
    impersonated: "33333333-3333-4333-8333-333333333333", member: "44444444-4444-4444-8444-444444444444",
};
export const ENDPOINT = "https://bannerlordcoop.test/api/mcp";

export type Database = Awaited<ReturnType<typeof migratedDatabase>>;

/** Applies the agent migrations over stub Auth tables and Supabase's default grants. */
export async function migratedDatabase() {
    const db = new PGlite();
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
        create schema auth;
        create table auth.users (id uuid primary key, raw_app_meta_data jsonb, deleted_at timestamptz, banned_until timestamptz);
        create table auth.sessions (id uuid primary key, user_id uuid);
        create table auth.mfa_amr_claims (session_id uuid, authentication_method text);
        create table public.website_impersonation_sessions (session_id uuid);
        insert into auth.users values ('${ADMIN}', '{"role":"Admin"}'), ('${MEMBER}', '{"role":"User"}');
        insert into auth.sessions values ('${SESSIONS.admin}', '${ADMIN}'), ('${SESSIONS.password}', '${ADMIN}'),
            ('${SESSIONS.impersonated}', '${ADMIN}'), ('${SESSIONS.member}', '${MEMBER}');
        insert into auth.mfa_amr_claims values ('${SESSIONS.admin}', 'oauth'), ('${SESSIONS.password}', 'password'), ('${SESSIONS.impersonated}', 'magiclink');
        insert into public.website_impersonation_sessions values ('${SESSIONS.impersonated}');
    `);
    for (const migration of ["20261222120000_website_agent_access", "20261222130000_website_agent_sign_in"])
        await db.exec(await readFile(`supabase/migrations/${migration}.sql`, "utf8"));
    return db;
}

/** A Supabase client whose `rpc` runs the SQL function as `service_role`, as PostgREST does. */
export function rpcClient(db: Database): Pick<SupabaseClient, "rpc"> {
    const rpc = (name: string, args: Record<string, unknown>) => db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        const names = Object.keys(args);
        const { rows } = await tx.query<{ data: unknown }>(`select public.${name}(${names.map((key, index) => `${key} => $${index + 1}`).join(", ")}) as data`, Object.values(args));
        return { data: rows[0]?.data ?? null, error: null };
    }).catch((error: { code?: string }) => ({ data: null, error }));
    return { rpc } as unknown as Pick<SupabaseClient, "rpc">;
}

/** Sends one MCP request with a bearer token through the endpoint. */
export function post(endpoint: (request: Request) => Promise<Response>, token: string | null, method: string, params: object = {}, headers: Record<string, string> = {}) {
    return endpoint(new Request(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
}

/** The JSON-RPC message of a JSON or single-event SSE response. */
export async function message(response: Response) {
    const text = await response.text();
    const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? text;
    return JSON.parse(data);
}

/** Calls one tool and returns its parsed JSON text. */
export async function callTool(endpoint: (request: Request) => Promise<Response>, key: string, name: string, args: object) {
    const { result } = await message(await post(endpoint, key, "tools/call", { name, arguments: args }));
    return JSON.parse(result.content[0].text);
}
