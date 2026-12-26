import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ role: "Admin" as string | null, rpc: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "bannerlordcoop.test" }) }));
vi.mock("next/navigation", () => ({
    redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
    notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/app/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/app/lib/supabase/server", () => {
    const user = () => mocks.role === null ? null : { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", app_metadata: { role: mocks.role } };
    const access_token = `h.${btoa(JSON.stringify({ session_id: "11111111-1111-4111-8111-111111111111" }))}.s`;
    return {
        getSupabaseServerViewer: async () => ({ user: user() }),
        getSupabaseServerClient: async () => ({ auth: {
            getUser: async () => ({ data: { user: user() }, error: null }),
            getSession: async () => ({ data: { session: user() && { user: user(), access_token } }, error: null }),
        } }),
    };
});
import { agentKeySha256 } from "@/app/lib/agents/agent-key";
import { renderToStaticMarkup } from "react-dom/server";
import { answerConnection } from "./actions";
import ConnectAgentPage from "./page";

const CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";
const REDIRECT = "http://localhost:53124/callback";
const request = {
    response_type: "code", client_id: CLIENT, redirect_uri: REDIRECT, code_challenge: "c".repeat(43), code_challenge_method: "S256", state: "s1",
    resource: "https://bannerlordcoop.test/api/mcp",
};

const renderPage = () => ConnectAgentPage({ searchParams: Promise.resolve(request) });
/** What the browser posts when the administrator presses a button on the untouched page. */
async function form(decision: "approve" | "deny") {
    document.body.innerHTML = renderToStaticMarkup(await renderPage());
    const button = document.querySelector<HTMLButtonElement>(`button[value="${decision}"]`)!;
    return new FormData(button.form!, button);
}
/** The address the page or an answer sends the browser to. */
const redirectOf = async (run: Promise<unknown>) =>
    new URL((await run.then(() => "", (error: Error) => error.message)).replace("REDIRECT ", ""), "https://bannerlordcoop.test");

beforeEach(() => {
    mocks.role = "Admin";
    mocks.rpc.mockReset().mockResolvedValue({ data: null, error: null });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ client_id: CLIENT, client_name: "Claude Code", redirect_uris: ["http://localhost/callback"] })));
});

it("does not exist for a signed-in member who is not an administrator", async () => {
    mocks.role = "Developer";
    await expect(renderPage()).rejects.toThrow("NOT_FOUND");
    expect(fetch).not.toHaveBeenCalled();
});

it("asks a signed-out visitor to sign in and keeps the whole request", async () => {
    mocks.role = null;
    const login = await redirectOf(renderPage());
    const next = new URL(login.searchParams.get("next")!, "https://bannerlordcoop.test");
    expect(next.pathname).toBe("/admin/agents/connect");
    expect(Object.fromEntries(next.searchParams)).toEqual(request);
});

it("shows an administrator who is asking and where approving leads", async () => {
    const html = renderToStaticMarkup(await renderPage());
    for (const text of ["Claude Code", "claude.ai", "localhost:53124", "a program on this computer"]) expect(html).toContain(text);
});

it("connects nothing for a member who posts the form without being an administrator", async () => {
    const approval = await form("approve");
    mocks.role = "Developer";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await answerConnection({}, approval)).toEqual({ error: expect.stringContaining("administrator session") });
    expect(mocks.rpc).not.toHaveBeenCalled();
});

it("an approval the database refuses returns an error and sends the client no code", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await answerConnection({}, await form("approve"))).toEqual({ error: expect.stringContaining("not connected") });
});

it("returns an approved client a code whose hash alone is stored, and a denied one only the refusal", async () => {
    const approved = await redirectOf(answerConnection({}, await form("approve")));
    const code = approved.searchParams.get("code")!;
    expect([approved.origin, approved.searchParams.get("state"), approved.searchParams.get("iss")]).toEqual(["http://localhost:53124", "s1", "https://bannerlordcoop.test"]);
    expect(mocks.rpc).toHaveBeenCalledWith("website_agent_connect", expect.objectContaining({
        p_code_sha256: agentKeySha256(code), p_scopes: ["vps.read"], p_client_id: CLIENT, p_redirect_uri: REDIRECT, p_code_challenge: request.code_challenge,
    }));
    expect(JSON.stringify(mocks.rpc.mock.calls)).not.toContain(code);

    const denied = await redirectOf(answerConnection({}, await form("deny")));
    expect([denied.searchParams.get("error"), denied.searchParams.get("code")]).toEqual(["access_denied", null]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
