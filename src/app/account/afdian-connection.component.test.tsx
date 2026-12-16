import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/app/account/actions", () => ({ linkDiscordAccount: vi.fn(), linkPatreonAccount: vi.fn(), linkAfdianAccount: vi.fn(), disconnectPatreonAccount: vi.fn(), disconnectDiscordAccount: vi.fn() }));
vi.mock("@/app/account/AccountStatusSync", () => ({ AccountStatusSync: () => null }));
vi.mock("@/app/components/layout/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/app/components/layout/Footer", () => ({ Footer: () => null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/lib/hosting/website-account-status", () => ({ getWebsiteAccountStatus: async () => null }));
const accountId = "aaaaaaaa-1111-4111-8111-111111111111";
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: accountId, identities: [] } } }), getSession: async () => ({ data: { session: { user: { id: accountId }, access_token: "test-token" } } }) },
    functions: { invoke: mocks.invoke },
}) }));
import AccountPage from "./page";

afterEach(() => vi.resetAllMocks());

/** Renders the account page with the given afdian-link status reply and query flag. */
async function page(reply: unknown, afdian?: string) {
    mocks.invoke.mockResolvedValue(reply);
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve(afdian ? { afdian } : {}) }));
    return view;
}

it("the account page shows the Afdian link state from afdian-link and hides the section when it cannot be read", async () => {
    const unlinked = await page({ data: { linked: false }, error: null });
    expect(unlinked.querySelector("#afdian-heading")?.textContent).toBe("Afdian (爱发电)");
    expect(unlinked.textContent).toContain("Connect Afdian");
    expect(mocks.invoke).toHaveBeenCalledWith("afdian-link", { headers: { Authorization: "Bearer test-token" }, body: { operation: "status" } });
    expect((await page({ data: { linked: true }, error: null })).textContent).toContain("Reconnect Afdian");
    expect((await page({ data: null, error: new Error("not deployed") })).querySelector("#afdian-heading")).toBeNull();
});

it("the account page explains an Afdian account already linked elsewhere", async () => {
    const alerts = [...(await page({ data: { linked: false }, error: null }, "in_use")).querySelectorAll('[role="alert"]')].map(alert => alert.textContent);
    expect(alerts).toContain("That Afdian account is already linked to another website account.");
});
