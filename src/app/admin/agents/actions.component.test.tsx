import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ role: "Admin", rpc: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: async () => {
    const user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", app_metadata: { role: mocks.role } };
    const claims = btoa(JSON.stringify({ session_id: "11111111-1111-4111-8111-111111111111" }));
    return { auth: { getUser: async () => ({ data: { user }, error: null }), getSession: async () => ({ data: { session: { user, access_token: `h.${claims}.s` } }, error: null }) } };
} }));
import { agentKeySha256 } from "@/app/lib/agents/agent-key";
import { createAgentKey } from "./actions";

/** A complete create form for an ordering key. */
function form(spendLimitUsd = "20") {
    const data = new FormData();
    for (const [name, value] of [["name", "buyer"], ["scopes", "vps.read"], ["scopes", "vps.order"], ["expiresInDays", "30"], ["spendLimitUsd", spendLimitUsd]]) data.append(name, value);
    return data;
}

beforeEach(() => {
    mocks.role = "Admin";
    mocks.rpc.mockReset().mockResolvedValue({ data: null, error: null });
});

it("returns a new key once and sends only its hash to the database", async () => {
    const { created } = await createAgentKey({}, form());
    expect(created?.key).toMatch(/^bcweb_/u);
    const [name, args] = mocks.rpc.mock.calls[0];
    expect(name).toBe("website_agent_create");
    expect(args).toMatchObject({ p_key_sha256: agentKeySha256(created!.key), p_spend_limit_microcents: 2_000_000_000 });
    expect(JSON.stringify(mocks.rpc.mock.calls)).not.toContain(created!.key);
});

it("issues nothing for a signed-in member who is not an administrator", async () => {
    mocks.role = "Developer";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await createAgentKey({}, form())).toEqual({ error: expect.stringContaining("not created") });
    expect(mocks.rpc).not.toHaveBeenCalled();
});

it("issues no ordering key without a spend limit", async () => {
    expect((await createAgentKey({}, form("0"))).error).toBeTruthy();
    expect(mocks.rpc).not.toHaveBeenCalled();
});
