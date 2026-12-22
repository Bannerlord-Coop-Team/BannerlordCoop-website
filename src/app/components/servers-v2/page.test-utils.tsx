import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { V2DisplayStatus, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });

/** A server of the signed-in owner as the API returns it. */
export const server: V2ServerView = {
    server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", user_id: "owner", name: "Iron Vale", region_code: "eu", visibility: "private", release_channel: "stable", image_digest: null,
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
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages, cheats: {} }}>{element}</LocalizationProvider>));
    return { container, unmount: () => act(async () => root.unmount()) };
}

/** Types into a field as a viewer does, so React notices. */
export async function type(field: HTMLInputElement, text: string) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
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
