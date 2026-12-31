import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AllServersDirectory } from "./AllServersDirectory";
import { ServerDirectoryTable } from "./ServerDirectoryTable";
import { LocalizationProvider } from "@/app/lib/localization/client";
import servers from "@/app/lib/localization/dictionaries/en/servers.json";
import serverCommon from "@/app/lib/localization/dictionaries/en/server-common.json";
import { parsePublicDirectoryQuery } from "./public-directory-query";

const entry = { passwordProtected: false, id: "unchanged-id", name: "Online {region} Campaign", status: "Online" as const, connectionType: "Direct" as const, joinUrl: "bannerlordcoop://join/unchanged-id", connectionAddress: "192.0.2.1:7210", players: 1234, manageUrl: "/servers/unchanged-id" };
const dictionary = { ...servers, "search.label": "Find campaigns", "search.placeholder": "Campaign query", "search.clear": "Reset query", "search.shown": { one: "Visible: {countLabel}", other: "Visible: {countLabel}" }, "search.empty": "No matching campaigns", "table.direct": "Direkt", "table.status.Online": "Running label", "table.name": "Campaign label", "table.manage": "Manage label" };

it("formats table numbers and translates enum labels without touching user names, addresses or routes", () => {
    const html = renderToStaticMarkup(<LocalizationProvider locale="pt-BR" messages={{ servers: dictionary, "server-common": serverCommon }}><ServerDirectoryTable servers={[entry]} emptyMessage="unused" /></LocalizationProvider>);
    expect(html).toContain("Online {region} Campaign");
    expect(html).toContain("Running label");
    expect(html).toContain("Campaign label");
    expect(html).toContain("Direkt");
    expect(html).toContain("1.234");
    expect(html).toContain('href="/servers/unchanged-id"');
    expect(html).toContain("192.0.2.1:7210");
});

it("renders zero, active and unknown counts next to the public release badges", () => {
    const html = renderToStaticMarkup(<LocalizationProvider locale="en" messages={{ servers, "server-common": serverCommon }}>
        <AllServersDirectory renderedAt={0} servers={[
            { ...entry, id: "empty", players: 0, releaseChannel: "stable", passwordProtected: false },
            { ...entry, id: "active", players: 7, releaseChannel: "nightly", passwordProtected: true },
            { ...entry, id: "stale", players: null, releaseChannel: "nightly", passwordProtected: true },
            { ...entry, id: "legacy", players: null, passwordProtected: true },
        ]} />
    </LocalizationProvider>);
    const document = new DOMParser().parseFromString(html, "text/html");
    const actions = Array.from(document.querySelectorAll("tbody tr td:last-child"));
    expect(actions.map(cell => cell.textContent?.includes("Ask the server owner for the password."))).toEqual([false, true, true, true]);
    expect(actions[3].querySelector("button")?.title).toContain(entry.connectionAddress);
    expect(Array.from(document.querySelectorAll("tbody tr"), row => [
        row.children[1].lastElementChild?.textContent,
        Array.from(row.children[2].querySelectorAll("span"), badge => badge.textContent),
    ])).toEqual([
        ["0", ["Direct", "Stable", "No password"]],
        ["7", ["Direct", "Nightly", "Password required"]],
        ["—", ["Direct", "Nightly", "Password required"]],
        ["—", ["Direct", "Password required"]],
    ]);
});

it("expires a displayed count at its deadline and removes it from Has players", async () => {
    vi.useFakeTimers();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const start = new Date("2026-12-01T04:00:00.000Z");
    vi.setSystemTime(start);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const deadline = new Date(start.valueOf() + 1000).toISOString();
    const render = (active: boolean) => <LocalizationProvider locale="en" messages={{ servers, "server-common": serverCommon }}>
        <AllServersDirectory key={String(active)} renderedAt={start.valueOf()} servers={[{ ...entry, players: 7, playerCountExpiresAt: deadline }]}
            initialQuery={parsePublicDirectoryQuery({ active: active ? "1" : "" })} />
    </LocalizationProvider>;
    try {
        await act(async () => root.render(render(false)));
        expect(container.querySelector("tbody tr td:nth-child(2) span:last-child")?.textContent).toBe("7");
        await act(async () => { vi.advanceTimersByTime(1000); });
        expect(container.querySelector("tbody tr td:nth-child(2) span:last-child")?.textContent).toBe("—");

        vi.setSystemTime(start);
        await act(async () => root.render(render(true)));
        expect(container.querySelector("tbody tr")).not.toBeNull();
        await act(async () => { vi.advanceTimersByTime(1000); });
        expect(container.querySelector("tbody tr")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
        vi.useRealTimers();
    }
});

it("expires counts in the initial HTML, including when Has players is selected", () => {
    const expiry = Date.parse("2026-12-01T04:00:00.000Z");
    const entries = [{ ...entry, players: 7, playerCountExpiresAt: new Date(expiry).toISOString() }];
    function render(active: boolean) {
        const html = renderToStaticMarkup(<LocalizationProvider locale="en" messages={{ servers, "server-common": serverCommon }}>
            <AllServersDirectory servers={entries} renderedAt={expiry}
                initialQuery={parsePublicDirectoryQuery({ active: active ? "1" : "" })} />
        </LocalizationProvider>);
        return new DOMParser().parseFromString(html, "text/html");
    }
    expect(render(false).querySelector("tbody tr td:nth-child(2) span:last-child")?.textContent).toBe("—");
    expect(render(true).querySelector("tbody tr")).toBeNull();
});

it("sorts and combines directory filters while retaining unrelated URL state", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const rows = [
        { ...entry, id: "atlas", name: "Atlas", players: null, releaseChannel: "nightly", passwordProtected: false },
        { ...entry, id: "cedar", name: "Cedar", players: 15, releaseChannel: "nightly", passwordProtected: true },
        { ...entry, id: "birch", name: "Birch", players: 12, releaseChannel: "nightly", passwordProtected: true },
        { ...entry, id: "ash", name: "Ash", players: 1, releaseChannel: "stable", passwordProtected: true },
        { ...entry, id: "haven", name: "Haven", players: 3, releaseChannel: "stable", passwordProtected: false },
        { ...entry, id: "dawn", name: "Dawn", players: 0, releaseChannel: "stable", passwordProtected: false },
        { ...entry, id: "grove", name: "Grove", players: 3, releaseChannel: "nightly", passwordProtected: false },
    ] as const;
    const names = () => Array.from(container.querySelectorAll("tbody td:first-child p:first-child"), name => name.textContent);
    async function select(index: number, value: string) {
        const control = container.querySelectorAll("select")[index];
        await act(async () => { control.value = value; control.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    window.history.replaceState(null, "", "/servers?source=keep#directory");
    try {
        await act(async () => root.render(<LocalizationProvider locale="en" messages={{ servers, "server-common": serverCommon }}>
            <AllServersDirectory servers={rows} renderedAt={0} initialQuery={parsePublicDirectoryQuery({ sort: "default" })} />
        </LocalizationProvider>));
        expect(names()).toEqual(["Grove", "Haven", "Dawn", "Atlas", "Cedar", "Birch", "Ash"]);
        expect(container.textContent).toContain("No password");
        expect(container.textContent).toContain("Password required");
        await select(0, "name");
        expect(names()).toEqual(["Ash", "Atlas", "Birch", "Cedar", "Dawn", "Grove", "Haven"]);
        await select(0, "players");
        expect(names()).toEqual(["Cedar", "Birch", "Grove", "Haven", "Ash", "Dawn", "Atlas"]);
        await select(0, "release");
        expect(names()).toEqual(["Ash", "Dawn", "Haven", "Atlas", "Birch", "Cedar", "Grove"]);
        await select(0, "password");
        expect(names()).toEqual(["Atlas", "Dawn", "Grove", "Haven", "Ash", "Birch", "Cedar"]);

        await select(1, "nightly");
        const [open, active] = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
        await act(async () => open.click());
        expect(names()).toEqual(["Atlas", "Grove"]);
        await act(async () => active.click());
        expect(names()).toEqual(["Grove"]);
        expect(new URL(window.location.href).searchParams.toString()).toBe("source=keep&sort=password&release=nightly&open=1&active=1");
        expect(window.location.hash).toBe("#directory");

        await act(async () => {
            window.history.replaceState(null, "", "/servers?q=daw&release=stable");
            window.dispatchEvent(new PopStateEvent("popstate"));
        });
        expect(names()).toEqual(["Dawn"]);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        window.history.replaceState(null, "", "/");
    }
});

it("searches translated connection presentation and keeps localized empty, count and clear states accessible", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    /** Exercises the real input handler rather than changing directory state directly. */
    async function search(value: string) {
        const input = container.querySelector("input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }
    try {
        await act(async () => root.render(<LocalizationProvider locale="en" messages={{ servers: dictionary, "server-common": serverCommon }}><AllServersDirectory servers={[entry]} renderedAt={0} /></LocalizationProvider>));
        expect(container.querySelector("label")?.textContent).toBe("Find campaigns");
        expect(container.querySelector("input")?.placeholder).toBe("Campaign query");
        await search("Direkt");
        expect(container.textContent).toContain(entry.name);
        expect(container.textContent).toContain("Visible: 1");
        await search("no-such-campaign");
        expect(container.textContent).toContain("No matching campaigns");
        expect(container.textContent).toContain("Visible: 0");
        const clear = container.querySelector<HTMLButtonElement>('button[aria-label="Reset query"]')!;
        await act(async () => clear.click());
        expect(container.querySelector("input")?.value).toBe("");
        expect(container.textContent).toContain(entry.name);
    } finally { await act(async () => root.unmount()); container.remove(); }
});
