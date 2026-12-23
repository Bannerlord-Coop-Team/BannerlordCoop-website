// @vitest-environment node
import { AuthApiError } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "192.0.2.1", "cf-connecting-ip": "198.51.100.7" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerViewer: async () => { throw new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"); } }));
import ServersRoute from "./page";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("asks for the public servers under the visitor's own address, also when their sign-in ended elsewhere", async () => {
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "https://v2.example");
    const api = vi.fn<typeof fetch>(async () => Response.json({ servers: [], has_more: false }));
    vi.stubGlobal("fetch", api);

    await ServersRoute({ searchParams: Promise.resolve({ page: "2" }) });

    expect(api.mock.calls.map(([address, init]) => [address, init?.headers])).toEqual([["https://v2.example/v2/public-servers?page=2", { "x-forwarded-for": "198.51.100.7" }]]);
});
