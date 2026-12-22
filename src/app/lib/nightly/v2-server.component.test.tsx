import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: mocks.getSupabaseServerClient }));

import { getNightlyV2Client } from "./v2-server";

it("an outage of Auth or of the session check rejects, never reading as signed out or as a usable client", async () => {
    const authOutage = new AuthRetryableFetchError("fetch failed", 0);
    mocks.getSupabaseServerClient.mockResolvedValueOnce({ auth: { getUser: async () => ({ data: { user: null }, error: authOutage }) } });
    await expect(getNightlyV2Client()).rejects.toBe(authOutage);

    const sessionCheckOutage = new Error("Session context unavailable.");
    mocks.getSupabaseServerClient.mockRejectedValueOnce(sessionCheckOutage);
    await expect(getNightlyV2Client()).rejects.toBe(sessionCheckOutage);
});
