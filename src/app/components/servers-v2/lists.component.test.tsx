import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2PublicServer } from "@/app/lib/control-plane-v2/contract";
import { displayStatus, render } from "./page.test-utils";
import { ServerLists, type OwnServer } from "./ServerLists";

const awake: V2PublicServer = { server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", name: "Iron Vale", region_code: "us-east", sleeping: false, password_set: true, external_port: 7210 };
const none = { ok: true as const, data: { servers: [], has_more: false } };

afterEach(() => { vi.unstubAllGlobals(); });

it("shows each of the viewer's servers with their role and its status, or why that is unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/a/") ? Response.json(displayStatus("OFFLOADED")) : Response.json({ error_code: "HOST_UNREACHABLE" }, { status: 503 })));
    const own = (guid: string, change: Partial<OwnServer> = {}) => ({ guid, name: `Server ${guid}`, isOwner: true, isDeleted: false, ...change });
    const { container, unmount } = await render(<ServerLists mine={{ ok: true, data: [own("a"), own("b", { isOwner: false }), own("c", { isDeleted: true })] }} funding={null} signInUrl="/login" publicServers={none} page={1} />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

    const rows = [...container.querySelectorAll("section:first-of-type li")].map((row) => row.textContent);
    expect(rows[0]).toBe("Server aOwnerSleeping");
    expect(rows[1]).toMatch(/^Server bManager.*machine/u);
    expect(rows[2]).toBe("Server cOwnerDeleted. Its backups can still be downloaded.");
    expect(container.querySelector("li a")!.getAttribute("href")).toBe("/v2/servers/a");
    expect(fetch).toHaveBeenCalledTimes(2);
    await unmount();
});

it("shows visitors the public servers and never sends players to one that sleeps", async () => {
    const hostile = "<img src=x onerror=alert(1)>\u202e";
    const { container, unmount } = await render(<ServerLists mine={null} funding={null} signInUrl="/login?next=x" publicServers={{ ok: true, data: { servers: [awake, { ...awake, server_guid: "b", name: hostile, sleeping: true, password_set: false, external_port: null }], has_more: true } }} page={2} />);

    const [first, second] = [...container.querySelectorAll("li")];
    expect(first.textContent).toContain("Region: US-East");
    expect(first.textContent).toContain("Password needed");
    expect(first.textContent).toContain(`${awake.server_guid}.bannerlordcoop.com:7210`);
    expect(second.querySelector("bdi")!.textContent).toBe(hostile);
    expect(second.textContent).toContain("Players can join only after its owner wakes it");
    expect(second.querySelector("button")).toBeNull();
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/login?next=x", "?page=1", "?page=3"]);
    await unmount();
});

it("says why a list could not be loaded and still shows the other", async () => {
    const { container, unmount } = await render(<ServerLists mine={{ ok: false, code: "UNAVAILABLE" }} funding={null} signInUrl="/login" publicServers={{ ok: true, data: { servers: [awake], has_more: false } }} page={1} />);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("cannot be reached");
    expect(container.textContent).toContain("Iron Vale");
    await unmount();
});
