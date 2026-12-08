import assert from "node:assert/strict";
import test from "node:test";
import {
    CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS,
    decodeControlPlaneAdminResponse,
    requestControlPlaneAdmin,
} from "./client";
import { sendControlPlaneAdmin } from "../../../../supabase/functions/_shared/control-plane-admin-protocol";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ORIGINAL_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

test("accepts per-host unavailable telemetry in a successful VPS read", () => {
    const result = { liveDataIncluded: true, hosts: [
        { name: "healthy", resources: { cpuPercent: 12.5 } },
        { name: "frozen", resources: null, liveData: { status: "unavailable", reason: "timeout" } },
    ] };
    assert.deepEqual(decodeControlPlaneAdminResponse(JSON.stringify({ version: 1, requestId: REQUEST_ID, ok: true, result }),
        REQUEST_ID, true), result);
});

test("calls the Supabase Edge Function with the current access token", async () => {
    assert.equal(CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS, 90_000);
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-key-with-enough-characters";
    let request: Request | undefined;
    globalThis.fetch = async (input, init) => {
        request = new Request(input, init);
        return Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: { healthy: true } });
    };

    try {
        const result = await requestControlPlaneAdmin<{ healthy: boolean }>({
            accessToken: "access-token-with-enough-characters",
            operation: "overview",
            requestId: REQUEST_ID,
        });

        assert.deepEqual(result, { healthy: true });
        assert.equal(request?.url, "https://project.supabase.co/functions/v1/control-plane-admin");
        assert.equal(request?.headers.get("apikey"), "publishable-key-with-enough-characters");
        assert.equal(request?.headers.get("authorization"), "Bearer access-token-with-enough-characters");
        assert.equal(request?.headers.get("content-type"), "application/json");
    } finally {
        globalThis.fetch = ORIGINAL_FETCH;
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_URL", ORIGINAL_URL);
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", ORIGINAL_KEY);
    }
});

test("carries a Retry-After delay from the Edge response to the inventory reader", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-key-with-enough-characters";
    globalThis.fetch = async () => Response.json({
        version: 1, requestId: REQUEST_ID, ok: false,
        error: { code: "rate_limited", message: "Try again shortly.", retryable: true },
    }, { status: 429, headers: { "Retry-After": "30" } });
    try {
        await assert.rejects(requestControlPlaneAdmin({
            accessToken: "access-token-with-enough-characters", operation: "vps-hosts", requestId: REQUEST_ID,
        }), { code: "rate_limited", retryable: true, retryAfterMilliseconds: 30_000 });
    } finally {
        globalThis.fetch = ORIGINAL_FETCH;
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_URL", ORIGINAL_URL);
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", ORIGINAL_KEY);
    }
});

function restoreEnvironment(name: string, value: string | undefined) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
}


test("cancels an in-flight admin request when its caller leaves", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable-key-with-enough-characters";
    const controller = new AbortController();
    let signal: AbortSignal | null | undefined;
    globalThis.fetch = async (_input, init) => {
        signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
            signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
        });
    };
    try {
        const request = requestControlPlaneAdmin({ accessToken: "test-token", operation: "vps-hosts", signal: controller.signal });
        const rejected = assert.rejects(request, { message: "The control plane could not be reached." });
        controller.abort();
        await rejected;
        assert.equal(signal?.aborted, true);
    } finally {
        globalThis.fetch = ORIGINAL_FETCH;
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_URL", ORIGINAL_URL);
        restoreEnvironment("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", ORIGINAL_KEY);
    }
});

test("TRM6: a CP-admin send past its timeout says it did not answer in time and keeps the abort as its cause", async () => {
    const neverAnswers: typeof fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
    await assert.rejects(sendControlPlaneAdmin({
        fetch: neverAnswers, endpoint: new URL("https://project.supabase.co/functions/v1/control-plane-admin"), timeoutMilliseconds: 20,
        publishableKey: "publishable-key", accessToken: "test-token", operation: "vps-hosts",
    }), (error: Error) => {
        assert.equal(error.message, "The control plane did not answer within 0.02 s.");
        assert.equal((error.cause as Error).name, "TimeoutError");
        return true;
    });
});
