import { createTranslator } from "@/app/lib/localization/translator";
import { TestLocalization, serverTestMessages } from "@/app/components/servers/ManagedServerLocalization.test-utils";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DownloadServerLogButton } from "./DownloadServerLogButton";

const { download, listParts } = vi.hoisted(() => ({ download: vi.fn(), listParts: vi.fn() }));
vi.mock("@/app/lib/hosting/server-files", () => ({ downloadMyServerLog: download, getMyServerLogParts: listParts }));
vi.mock("@/app/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: "user" }, access_token: "token" } } }) } }) }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    download.mockReset();
    listParts.mockReset().mockResolvedValue([]);
    container = document.createElement("div");
    root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("downloads the server file with its original name and shows API errors", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    download.mockResolvedValueOnce({ filename: "latest.log", blob: new Blob(["hi"]) });
    const createUrl = vi.fn(() => "blob:log");
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createUrl; static revokeObjectURL = vi.fn(); });
    let filename = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
    await act(async () => root.render(<TestLocalization>{<DownloadServerLogButton serverId="server" userId="user" className="existing-server-button" />} </TestLocalization>));
    expect(container.querySelector("div > button")).not.toBeNull();
    expect(container.querySelector("button")!.className).toBe("existing-server-button");
    await act(async () => container.querySelector("button")!.click());
    expect(download).toHaveBeenCalledWith("token", "server", {
        notFound: serverTestMessages["managed-server"]["log.notFound"],
        tooLarge: serverTestMessages["managed-server"]["log.tooLarge"],
        unavailable: serverTestMessages["managed-server"]["log.unavailable"],
        incomplete: serverTestMessages["managed-server"]["log.incomplete"],
        invalid: serverTestMessages["managed-server"]["log.invalid"],
        endpoint: {
            notConfigured: serverTestMessages["managed-server"]["log.notConfigured"],
            invalidUrl: serverTestMessages["managed-server"]["log.invalidUrl"],
            invalidKey: serverTestMessages["managed-server"]["log.invalidKey"],
        },
    }, undefined);
    expect(filename).toBe("latest.log");
    expect(createUrl.mock.calls).toHaveLength(1);
    download.mockRejectedValueOnce(new Error("No .log file was found."));
    await act(async () => container.querySelector("button")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("No .log file was found.");
    expect(container.querySelector("button")!.disabled).toBe(false);
});

it("explains an empty log instead of saving an empty file", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    download.mockResolvedValueOnce({ filename: "Coop_server.log", blob: new Blob([]) });
    const createUrl = vi.fn(() => "blob:log");
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createUrl; static revokeObjectURL = vi.fn(); });
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TestLocalization>{<DownloadServerLogButton serverId="server" userId="user" className="existing-server-button" />} </TestLocalization>));
    await act(async () => container.querySelector("button")!.click());
    expect(createUrl).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')!.textContent).toBe("The server’s log file is empty right now. It fills in as the game runs — try again in a minute.");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector("button")!.disabled).toBe(false);
    expect(container.querySelector("button")!.textContent).toBe("Download logs");
    download.mockResolvedValueOnce({ filename: "Coop_server.log", blob: new Blob(["started"]) });
    await act(async () => container.querySelector("button")!.click());
    expect(save).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="status"]')).toBeNull();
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
    expect(container.querySelectorAll("li")[2].querySelector("button")).toBeNull();
    expect(download).not.toHaveBeenCalled();

    download.mockResolvedValueOnce({ filename: "Coop_server.log.3", blob: new Blob(["part three"]) });
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:part"); static revokeObjectURL = vi.fn(); });
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("Coop_server.log.3");
    });
    await act(async () => container.querySelectorAll<HTMLButtonElement>("li button")[2].click());
    expect(download).toHaveBeenCalledExactlyOnceWith("token", "server", expect.any(Object), "Coop_server.log.3");
    expect(save).toHaveBeenCalledOnce();
});

it("shows just the startup file when the server only has one log", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    listParts.mockResolvedValueOnce(["Coop_server.log"]);
    await act(async () => root.render(<TestLocalization><DownloadServerLogButton serverId="server" userId="user" className="server-button" /></TestLocalization>));
    await act(async () => container.querySelector("button")!.click());
    expect([...container.querySelectorAll("li")].map(row => row.textContent)).toEqual(["Coop_server.log"]);
    expect(download).not.toHaveBeenCalled();
});

// Resolves real English messages without reading cookies in standalone tests.
vi.mock("@/app/lib/localization/server", () => ({
    getLocale: async () => "en",
    getMessages: async () => serverTestMessages,
    getTranslations: async (namespace: keyof typeof serverTestMessages) => createTranslator("en", serverTestMessages[namespace]),
}));
