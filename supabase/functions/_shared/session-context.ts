import { boundedJson, record, UUID } from "./membership.ts";

const AUTH_TIMEOUT_MS = 4_000;

/** A missing or invalid bearer token or Auth user; callers answer 401. Other failures stay generic errors. */
export class WebsiteUnauthorized extends Error {
    constructor() { super('Unauthorized'); }
}

/** Resolves the bearer token's Auth user, verifies its session context for `action` and returns the user's UUID. */
export async function authenticateWebsiteUser(options: {
    supabaseUrl: string; key: string; authorization: string | null; action: string; fetch?: typeof fetch;
}): Promise<string> {
    const { authorization } = options;
    if (!authorization?.startsWith('Bearer ')) throw new WebsiteUnauthorized();
    const response = await (options.fetch ?? fetch)(new URL('/auth/v1/user', options.supabaseUrl), {
        headers: { apikey: options.key, authorization },
        cache: 'no-store',
        redirect: 'manual', // workerd rejects redirect: 'error'; a manual 3xx is not ok.
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
    if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        if (response.status >= 400 && response.status < 500) throw new WebsiteUnauthorized();
        throw new Error('auth_unavailable');
    }
    const user = await boundedJson(response);
    if (!record(user) || typeof user.id !== 'string' || !UUID.test(user.id)) throw new WebsiteUnauthorized();
    await verifyWebsiteSessionContext({ ...options, authorization, userId: user.id });
    return user.id;
}

/**
 * Verify current session context against a verified identity, allowing both reads to overlap.
 * Returns the verified impersonation grant ID, or null for an ordinary session.
 */
export async function verifyWebsiteSessionContext(options: {
    supabaseUrl: string; key: string; authorization: string; userId: string | Promise<string>; action: string; fetch?: typeof fetch; requestId?: string; signal?: AbortSignal;
}): Promise<{ impersonationId: string | null }> {
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(AUTH_TIMEOUT_MS)]) : AbortSignal.timeout(AUTH_TIMEOUT_MS);
    const [context, userId] = await Promise.all([
        (async () => {
            const response = await (options.fetch ?? fetch)(new URL('/rest/v1/rpc/website_session_context', options.supabaseUrl), {
                method: 'POST', cache: 'no-store', redirect: 'manual', signal, // workerd rejects redirect: 'error'; a manual 3xx is not ok.
                headers: { apikey: options.key, authorization: options.authorization, 'content-type': 'application/json' },
                body: JSON.stringify({ p_action: options.action, p_request_id: options.requestId ?? crypto.randomUUID() }),
            });
            if (signal.aborted || !response.ok) {
                void response.body?.cancel().catch(() => undefined);
                throw new Error('session_context_unavailable');
            }
            const context = await boundedJson(response, 4096);
            signal.throwIfAborted();
            return context;
        })(),
        options.userId,
    ]);
    options.signal?.throwIfAborted();
    if (!record(context) || !('impersonationId' in context)) throw new Error('session_context_invalid');
    if (context.impersonationId === null) return { impersonationId: null };
    if (typeof context.impersonationId !== 'string' || !UUID.test(context.impersonationId) || !('targetId' in context) || context.targetId !== userId
        || !('actorId' in context) || typeof context.actorId !== 'string' || !UUID.test(context.actorId)
        || typeof context.expiresAt !== 'string' || !Number.isFinite(Date.parse(context.expiresAt)) || Date.parse(context.expiresAt) <= Date.now()) throw new Error('session_context_invalid');
    return { impersonationId: context.impersonationId };
}
