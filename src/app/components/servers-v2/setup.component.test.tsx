import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, type } from "./page.test-utils";
import { SetupServer } from "./SetupServer";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/account/actions", () => ({ linkPatreonAccount: vi.fn() }));

/** What the site answers: the Regions, and the reply to a new server. */
const answer = vi.fn<(init: RequestInit) => Response>();

beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => url === "/api/v2/regions"
        ? Response.json([{ region_code: "us-west", free_slots: 0 }, { region_code: "us-east", free_slots: 2 }, { region_code: "germany", free_slots: 1 }])
        : url === "/api/v2/servers" ? answer(init) : Response.json({ error_code: "GONE" }, { status: 410 })));
});
afterEach(() => { vi.unstubAllGlobals(); push.mockReset(); answer.mockReset(); });

/** Opens the dialog and gives access to what is in it. */
async function openSetup() {
    const { container, unmount } = await render(<SetupServer funding={{ ok: true, data: { is_funded: true } }} />);
    // A form is only submitted while it is in a document.
    document.body.replaceChildren(container);
    const click = (name: string) => act(async () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === name)!.click());
    await click("Set up server");
    return { container, unmount, click, field: <T extends HTMLElement>(label: string) => container.querySelector<T>(`dialog [aria-label="${label}"]`)! };
}

it("creates the server with the chosen name, channel, Region and visibility, but not in a full Region, and opens its page", async () => {
    answer.mockReturnValue(Response.json({ server_guid: "new-server" }, { status: 202 }));
    const { container, unmount, click, field } = await openSetup();
    const region = () => container.querySelector<HTMLInputElement>('[name="region"]:checked')!.value;
    expect(region()).toBe("us-east");

    await type(field("Server name"), "  Oak Hall ");
    await act(async () => { const select = field<HTMLSelectElement>("Release channel"); select.value = "nightly"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => container.querySelector<HTMLInputElement>('[value="us-west"]')!.click());
    expect(container.querySelector("dialog")!.textContent).toContain("This Region is full.");
    await click("Create server");
    expect(answer).not.toHaveBeenCalled();
    await click("Europe");
    expect(region()).toBe("germany");
    await act(async () => field("Directory visibility").querySelectorAll("input")[1].click());
    await click("Create server");

    expect(JSON.parse(String(answer.mock.calls[0][0].body))).toEqual({ name: "Oak Hall", region_code: "germany", visibility: "public", release_channel: "nightly" });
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
    expect(refusal.querySelector("a")!.getAttribute("href")).toBe("/hosting");
    expect(field<HTMLInputElement>("Server name").value).toBe("Oak Hall");
    expect(push).not.toHaveBeenCalled();
    await unmount();
});
