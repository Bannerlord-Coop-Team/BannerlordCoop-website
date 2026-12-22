import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn(), fetch: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({
    getSupabaseServerClient: async () => ({ auth: { getUser: mocks.getUser, getSession: mocks.getSession } }),
}));
vi.mock("./server-effects", async (original) => ({ ...await original<typeof import("./server-effects")>(), globalFetch: mocks.fetch }));

import { GENERIC_ERROR_MESSAGE } from "./messages";
import { approveActionResult, loadV2PortalView } from "./v2-flows";
import { getNightlyV2Client } from "./v2-server";

beforeEach(() => {
    vi.stubEnv("NIGHTLY_V2_FUNCTION_URL", "https://project.supabase.co/functions/v1/nightly-gateway-v2");
    vi.stubEnv("NIGHTLY_WEBSITE_KEY", "website-key-value");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "token", user: { id: "user-a" } } } });
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

it("during an Auth outage the v2 pages and actions show the generic error instead of crashing or asking to sign in", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError("fetch failed", 0) });
    const client = await getNightlyV2Client();
    expect(await loadV2PortalView(client!)).toEqual({ kind: "error", message: GENERIC_ERROR_MESSAGE });
    expect(await approveActionResult({ sameOrigin: true, client }, "ABCD-EF23")).toEqual({
        state: { kind: "confirm", error: GENERIC_ERROR_MESSAGE },
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledExactlyOnceWith({ event: "nightly_v2_auth_unavailable", error: "AuthRetryableFetchError" });
});
