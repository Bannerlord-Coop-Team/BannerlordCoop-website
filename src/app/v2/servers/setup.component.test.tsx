import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/account/actions", () => ({ linkPatreonAccount: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerViewer: async () => ({ user: { id: "viewer" }, accessToken: "user-jwt" }) }));
import { render } from "@/app/components/servers-v2/page.test-utils";
import ServersRoute from "./page";

const own = { server_guid: "a", name: "Iron Vale", user_id: "viewer", deleted_at: null };
const managed = { ...own, server_guid: "b", user_id: "someone" };
const deleted = { ...own, server_guid: "c", deleted_at: "2026-12-22T10:00:00Z" };
const funded = Response.json({ is_funded: true }), unfunded = Response.json({ is_funded: false });

beforeEach(() => { vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "https://v2.example"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([
    { who: "a member who only manages or deleted servers", servers: [managed, deleted], funding: funded, button: true, links: [] },
    { who: "someone who owns a server", servers: [own], funding: funded, button: false, links: [] },
    { who: "someone without a membership", servers: [], funding: unfunded, button: false, links: ["Link Patreon", "/hosting"] },
    { who: "someone whose membership can't be checked", servers: [], funding: Response.json({ error_code: "FUNDING_UNKNOWN" }, { status: 503 }), button: false, links: [], says: "The membership could not be checked right now" },
])("shows $who the right way to a server", async ({ servers, funding, button, links, says }) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/v2/funding") ? funding.clone()
        : url.endsWith("/status") ? Response.json({ error_code: "HOST_UNREACHABLE" }, { status: 503 }) : Response.json(url.endsWith("/v2/servers") ? servers : { servers: [], has_more: false })));

    const { container, unmount } = await render(await ServersRoute({ searchParams: Promise.resolve({}) }));
    const card = container.querySelector('section[aria-labelledby="available-server-heading"]');
    expect([...container.querySelectorAll("button")].some(({ textContent }) => textContent?.trim() === "Set up server")).toBe(button);
    expect([...card?.querySelectorAll("form button, a") ?? []].map((way) => way.getAttribute("href") ?? way.textContent)).toEqual(links);
    if (says) expect(card!.textContent).toContain(says);
    await unmount();
});
