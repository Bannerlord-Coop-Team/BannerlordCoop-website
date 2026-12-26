import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, type } from "./page.test-utils";
import { ServerLists, type OwnServer } from "./ServerLists";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const none = { ok: true as const, data: { servers: [], has_more: false } };
const own: OwnServer = { guid: "a", name: "Iron Vale", isOwner: true, isDeleted: false };
/** The servers page of a signed-in viewer. */
const page = (...mine: OwnServer[]) => render(<ServerLists mine={{ ok: true, data: mine }} signInUrl="/login" publicServers={none} page={1} />);
/** What the site answers: the Regions, and the reply to a new server. */
const answer = vi.fn<(init: RequestInit) => Response>();

beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => url === "/api/v2/regions"
        ? Response.json([{ region_code: "asia", free_slots: 0 }, { region_code: "eu", free_slots: 2 }, { region_code: "us", free_slots: 1 }])
        : url === "/api/v2/servers" ? answer(init) : Response.json({ error_code: "GONE" }, { status: 410 })));
});
afterEach(() => { vi.unstubAllGlobals(); push.mockReset(); answer.mockReset(); });

/** Opens the dialog and gives access to what is in it. */
async function openSetup() {
    const { container, unmount } = await page();
    // A form is only submitted while it is in a document.
    document.body.replaceChildren(container);
    const click = (name: string) => act(async () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent === name)!.click());
    await click("Set up server");
    return { container, unmount, click, field: <T extends HTMLElement>(label: string) => container.querySelector<T>(`dialog [aria-label="${label}"]`)! };
}

it("offers a server only to someone who owns none, however many they manage or have deleted", async () => {
    for (const [mine, offered] of [[[], true], [[{ ...own, isOwner: false }, { ...own, guid: "b", isDeleted: true }], true], [[own], false]] as const) {
        const { container, unmount } = await page(...mine);
        expect(container.textContent!.includes("Set up your server")).toBe(offered);
        await unmount();
    }
});

it("creates the server with the chosen name, channel, Region and visibility, and opens its page", async () => {
    answer.mockReturnValue(Response.json({ server_guid: "new-server" }, { status: 202 }));
    const { unmount, click, field } = await openSetup();
    expect(field<HTMLSelectElement>("Region").value).toBe("eu");

    await type(field("Server name"), "  Oak Hall ");
    for (const [label, value] of [["Region", "us"], ["Release channel", "nightly"]]) {
        await act(async () => { const select = field<HTMLSelectElement>(label); select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await act(async () => field("Directory visibility").querySelectorAll("input")[1].click());
    await click("Create server");

    expect(JSON.parse(String(answer.mock.calls[0][0].body))).toEqual({ name: "Oak Hall", region_code: "us", visibility: "public", release_channel: "nightly" });
    expect(push).toHaveBeenCalledWith("/v2/servers/new-server");
    await unmount();
});

it("sends someone without a membership to where they can get one, and keeps what they entered", async () => {
    answer.mockReturnValue(Response.json({ error_code: "FUNDING_DENIED" }, { status: 402 }));
    const { container, unmount, click, field } = await openSetup();
    await type(field("Server name"), "Oak Hall");
    await click("Create server");

    const refusal = container.querySelector('dialog [role="alert"]')!;
    expect(refusal.textContent).toContain("You need an active membership");
    expect(refusal.querySelector("a")!.getAttribute("href")).toBe("/support");
    expect(field<HTMLInputElement>("Server name").value).toBe("Oak Hall");
    expect(push).not.toHaveBeenCalled();
    await unmount();
});
