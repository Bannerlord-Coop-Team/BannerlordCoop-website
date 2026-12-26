import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AGENT_SCOPES, type AgentScope } from "./agent-scopes";

// The ports for agents, their tokens and their audit log, and their implementation over the `website_agent_*` SQL functions,
// which hold every rule: liveness, scopes, rate limit, idempotency and spend limit (docs/agent-access.md).

const principalSchema = z.object({ id: z.uuid(), scopes: z.array(z.enum(AGENT_SCOPES)), expiresAt: z.string() });
const admissionSchema = z.discriminatedUnion("status", [
    z.object({ status: z.literal("started"), eventId: z.uuid() }),
    z.object({ status: z.literal("replay"), result: z.unknown() }),
    z.object({ status: z.literal("denied"), code: z.enum([
        "agent_inactive", "rate_limited", "scope_missing", "idempotency_key_reused", "outcome_unknown", "spend_limit_exceeded",
    ]) }),
]);
const overviewSchema = z.object({
    agents: z.array(principalSchema.extend({
        name: z.string(), createdBy: z.uuid(), spendLimitMicrocents: z.number(), spentMicrocents: z.number(),
        status: z.enum(["active", "expired", "revoked", "issuer_not_admin"]),
    })),
    events: z.array(z.object({
        id: z.uuid(), agentId: z.uuid(), action: z.string(), request: z.record(z.string(), z.unknown()), amountMicrocents: z.number().nullable(),
        outcome: z.enum(["started", "succeeded", "failed", "unknown"]), errorCode: z.string().nullable(), startedAt: z.string(),
    })),
});

const issuedTokensSchema = z.object({ scopes: z.array(z.enum(AGENT_SCOPES)), expiresInSeconds: z.number() });

/** A live agent, as its key or access token authenticates it. */
export type AgentPrincipal = z.infer<typeof principalSchema>;
/** Whether an action may run: started under a new audit event, replayed from a finished one, or denied. */
export type Admission = z.infer<typeof admissionSchema>;
/** Every agent and the newest audit events, as the admin page shows them; never a key, token or hash. */
export type AgentOverview = z.infer<typeof overviewSchema>;

/** One action an agent asks for; `spend` is required for any scope but `vps.read`. */
export type AgentAction = {
    agentId: string;
    name: string;
    scope: AgentScope;
    request: Record<string, unknown>;
    spend?: { idempotencyKey: string; amountMicrocents: number };
};
/** How an admitted action ended: `failed` means nothing was applied, `unknown` that it may have been. */
export type Settlement = { outcome: "succeeded" | "failed" | "unknown"; errorCode?: string; result?: unknown };

/** Admits and audits agent requests; the MCP endpoint depends on this. */
export type AgentGate = {
    authenticate(keySha256: string): Promise<AgentPrincipal | null>;
    begin(action: AgentAction): Promise<Admission>;
    finish(eventId: string, settlement: Settlement): Promise<void>;
};

/** The administrator session an agent is changed from. */
export type AdminSession = { userId: string; sessionId: string };
/** What an administrator allows an agent. */
export type AgentGrant = { name: string; scopes: readonly AgentScope[]; expiresInDays: number; spendLimitMicrocents: number };
export type NewAgent = AgentGrant & { keySha256: string };
/** The client an administrator approved, and the hash of the code it will exchange. */
export type NewConnection = { clientId: string; redirectUri: string; codeChallenge: string; codeSha256: string };

/** Issues, connects, revokes and lists agents; only the admin pages depend on this. */
export type AgentKeyAdmin = {
    /** Stores a new key and returns its agent id. */
    create(admin: AdminSession, agent: NewAgent): Promise<string>;
    /** Stores a new agent without a key, which its client reaches by exchanging the code. */
    connect(admin: AdminSession, grant: AgentGrant, connection: NewConnection): Promise<void>;
    revoke(admin: AdminSession, agentId: string): Promise<void>;
    overview(): Promise<AgentOverview>;
};

/** The hashes of a token pair about to be handed out. */
export type TokenHashes = { accessSha256: string; refreshSha256: string };
/** What a client is told about its new pair. */
export type IssuedTokens = z.infer<typeof issuedTokensSchema>;

/** Swaps single-use secrets for token pairs, or answers null when they are unusable; the token endpoint depends on this. */
export type AgentTokens = {
    exchangeCode(code: NewConnection, pair: TokenHashes): Promise<IssuedTokens | null>;
    refresh(old: { refreshSha256: string; clientId: string }, pair: TokenHashes): Promise<IssuedTokens | null>;
};

type Rpc = Pick<SupabaseClient, "rpc">;

/** Calls one agent SQL function; a failure names the function and its SQLSTATE or HTTP status (0 without a response), never its arguments. */
async function call(client: Rpc, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const { data, error, status } = await client.rpc(name, args);
    if (error) throw new Error(`${name} failed (${error.code || `HTTP ${status}`})`);
    return data;
}

/** Implements the agent gate over a service-role Supabase client. */
export function createAgentGate(client: Rpc): AgentGate {
    return {
        authenticate: async (keySha256) => principalSchema.nullable().parse(await call(client, "website_agent_authenticate", { p_key_sha256: keySha256 })),
        begin: async ({ agentId, name, scope, request, spend }) => admissionSchema.parse(await call(client, "website_agent_begin", {
            p_agent_id: agentId, p_action: name, p_scope: scope, p_request: request,
            p_idempotency_key: spend?.idempotencyKey ?? null, p_amount_microcents: spend?.amountMicrocents ?? null,
        })),
        finish: async (eventId, { outcome, errorCode, result }) => {
            await call(client, "website_agent_finish", { p_event_id: eventId, p_outcome: outcome, p_error_code: errorCode ?? null, p_result: result ?? null });
        },
    };
}

/** Implements agent administration over a service-role Supabase client; SQL re-checks the administrator's session. */
export function createAgentKeyAdmin(client: Rpc): AgentKeyAdmin {
    return {
        create: async ({ userId, sessionId }, { name, scopes, keySha256, expiresInDays, spendLimitMicrocents }) => z.uuid().parse(
            await call(client, "website_agent_create", {
                p_admin_id: userId, p_session_id: sessionId, p_name: name, p_scopes: scopes, p_key_sha256: keySha256,
                p_expires_in_days: expiresInDays, p_spend_limit_microcents: spendLimitMicrocents,
            }),
        ),
        connect: async ({ userId, sessionId }, { name, scopes, expiresInDays, spendLimitMicrocents }, { clientId, redirectUri, codeChallenge, codeSha256 }) => {
            await call(client, "website_agent_connect", {
                p_admin_id: userId, p_session_id: sessionId, p_name: name, p_scopes: scopes, p_expires_in_days: expiresInDays,
                p_spend_limit_microcents: spendLimitMicrocents, p_client_id: clientId, p_redirect_uri: redirectUri, p_code_challenge: codeChallenge, p_code_sha256: codeSha256,
            });
        },
        revoke: async ({ userId, sessionId }, agentId) => {
            await call(client, "website_agent_revoke", { p_admin_id: userId, p_session_id: sessionId, p_agent_id: agentId });
        },
        overview: async () => overviewSchema.parse(await call(client, "website_agent_overview")),
    };
}

/** Implements token issuing over a service-role Supabase client. */
export function createAgentTokens(client: Rpc): AgentTokens {
    const issue = async (name: string, args: Record<string, unknown>, { accessSha256, refreshSha256 }: TokenHashes) =>
        issuedTokensSchema.nullable().parse(await call(client, name, { ...args, p_access_sha256: accessSha256, p_refresh_sha256: refreshSha256 }));
    return {
        exchangeCode: ({ codeSha256, clientId, redirectUri, codeChallenge }, pair) => issue("website_agent_exchange_code", {
            p_code_sha256: codeSha256, p_client_id: clientId, p_redirect_uri: redirectUri, p_code_challenge: codeChallenge,
        }, pair),
        refresh: ({ refreshSha256, clientId }, pair) => issue("website_agent_refresh", { p_old_refresh_sha256: refreshSha256, p_client_id: clientId }, pair),
    };
}
