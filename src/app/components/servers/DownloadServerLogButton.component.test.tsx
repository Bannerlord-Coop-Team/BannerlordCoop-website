import { createTranslator } from "@/app/lib/localization/translator";
import { TestLocalization, serverTestMessages } from "@/app/components/servers/ManagedServerLocalization.test-utils";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DownloadServerLogButton } from "./DownloadServerLogButton";

const listParts = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hosting/server-files", () => ({ getMyServerLogParts: listParts }));
vi.mock("@/app/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: "user" }, access_token: "token" } } }) } }) }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    listParts.mockReset().mockResolvedValue([]);
    container = document.createElement("div");
    root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("starts a native latest-log download for an empty inventory and reports inventory failures", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.getAttribute("href")).toBe("/api/servers/server/logs/download");
        expect(this.hasAttribute("download")).toBe(true);
    });
    await act(async () => root.render(<TestLocalization><DownloadServerLogButton serverId="server" userId="user" className="existing-server-button" /></TestLocalization>));
    const button = container.querySelector("button")!;
    expect(button.className).toBe("existing-server-button");
    await act(async () => button.click());
    expect(click).toHaveBeenCalledOnce();
    expect(listParts).toHaveBeenCalledWith("token", "server", {
        unavailable: serverTestMessages["managed-server"]["log.unavailable"],
        invalid: serverTestMessages["managed-server"]["log.invalid"],
    });
    listParts.mockRejectedValueOnce(new Error("Log inventory could not be loaded."));
    await act(async () => button.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Log inventory could not be loaded.");
    expect(button.disabled).toBe(false);
});

it("shows available parts in order, marks interior gaps, and downloads only the selected part", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    listParts.mockResolvedValueOnce(["Coop_server.log", "Coop_server.log.1", "Coop_server.log.3"]);
    await act(async () => root.render(<TestLocalization><DownloadServerLogButton serverId="server" userId="user" className="server-button" /></TestLocalization>));
    const toggle = container.querySelector("button")!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect([...container.querySelectorAll("li")].map(row => row.textContent)).toEqual([
        "Coop_server.log", "Coop_server.log.1", "Coop_server.log.2Missing", "Coop_server.log.3",
    ]);
    expect(container.querySelectorAll("li")[2].querySelector("a")).toBeNull();
    expect([...container.querySelectorAll("li a")].map(link => [link.getAttribute("href"), link.getAttribute("download")])).toEqual([
        ["/api/servers/server/logs/download?filename=Coop_server.log", "Coop_server.log"],
        ["/api/servers/server/logs/download?filename=Coop_server.log.1", "Coop_server.log.1"],
        ["/api/servers/server/logs/download?filename=Coop_server.log.3", "Coop_server.log.3"],
    ]);
});

it("shows just the startup file when the server only has one log", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    listParts.mockResolvedValueOnce(["Coop_server.log"]);
    await act(async () => root.render(<TestLocalization><DownloadServerLogButton serverId="server" userId="user" className="server-button" /></TestLocalization>));
    await act(async () => container.querySelector("button")!.click());
    expect([...container.querySelectorAll("li")].map(row => row.textContent)).toEqual(["Coop_server.log"]);
});

// Resolves real English messages without reading cookies in standalone tests.
vi.mock("@/app/lib/localization/server", () => ({
    getLocale: async () => "en",
    getMessages: async () => serverTestMessages,
    getTranslations: async (namespace: keyof typeof serverTestMessages) => createTranslator("en", serverTestMessages[namespace]),
}));
