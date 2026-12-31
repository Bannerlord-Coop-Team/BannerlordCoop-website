import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import type { V2DisplayStatus, V2ErrorCode, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import servers from "@/app/lib/localization/dictionaries/en/servers.json";
import { ServerPage } from "./ServerPage";
import type { Tab } from "./tabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });

/** A server of the signed-in owner as the API returns it. */
export const server: V2ServerView = {
    server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", user_id: "owner", name: "Iron Vale", region_code: "germany", visibility: "private", release_channel: "stable", image_digest: null,
    slot_id: "slot-1", public_ipv4: null, external_port: 7210, grace_started_at: null, deleted_at: null, crash_notices: [],
};

/** A status of the given kind with nothing else to tell but `change`. */
export function displayStatus(kind: V2DisplayStatus["kind"], change: Partial<V2DisplayStatus> = {}): V2DisplayStatus {
    return { kind, active_operation: null, current_step: null, progress_percent: null, exit_code: null, players: null, speed: null, last_operation: null, ...change };
}

/** Renders part of the page in English. */
export async function render(element: ReactNode) {
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages, cheats: {}, servers }}>{element}</LocalizationProvider>));
    return { container, unmount: () => act(async () => root.unmount()) };
}

/** Types into a field as a viewer does, so React notices. */
export async function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
    await act(async () => field.dispatchEvent(new Event("input", { bubbles: true })));
}

/** The browser's WebSocket, driven by the test. */
export class FakeSocket {
    static readonly OPEN = 1;
    static opened: FakeSocket[] = [];
    readyState = 1;
    sent: string[] = [];
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { reason: string }) => void) | null = null;
    constructor(readonly url: string) { FakeSocket.opened.push(this); }
    send(data: string) { this.sent.push(data); }
    close() { this.readyState = 3; }
    say(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
    get requests() { return this.sent.map((data) => JSON.parse(data)).filter(({ type }) => type !== "received"); }
    drop(reason = "") { this.readyState = 3; this.onclose?.({ reason }); }
}

type Api = { /** What each path returns. */ answers?: Record<string, unknown>; /** Paths whose read fails. */ failing?: string[]; /** Why every action is refused. */ refusal?: { error_code: V2ErrorCode; save_name?: string }; view?: V2ServerView; isOwner?: boolean; isMaintainer?: boolean };

/** Opens a tab of a server in the given state; `asked` collects what the page asks of the API besides reading, and `replies` may change what it reads next. */
export async function openPage(tab: Tab, kind: V2DisplayStatus["kind"], { answers, failing = [], refusal, view = server, isOwner = true, isMaintainer = false }: Api = {}) {
    const asked: unknown[] = [];
    const replies: Record<string, unknown> = { "": view, status: displayStatus(kind), backups: [], saves: [], ...answers };
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        const path = url.split("/").slice(5).join("/");
        if (failing.includes(path)) return Response.json({ error_code: "UNAVAILABLE" }, { status: 503 });
        if (init.method !== "GET") asked.push([path, init.body && JSON.parse(String(init.body))]);
        return init.method !== "GET" && refusal ? Response.json(refusal, { status: 409 }) : Response.json(replies[path] ?? {});
    }));
    const page = await render(<ServerPage server={view} status={displayStatus(kind)} isOwner={isOwner} isMaintainer={isMaintainer} initialTab={tab} />);
    await act(async () => FakeSocket.opened.at(-1)!.say({ type: "status", console_attached: true, server: displayStatus(kind) }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const button = (name: string) => [...page.container.querySelectorAll("button")].find(({ textContent }) => textContent === name);
    return { ...page, asked, replies, button, click: (name: string) => act(async () => button(name)!.click()), text: () => page.container.textContent! };
}
