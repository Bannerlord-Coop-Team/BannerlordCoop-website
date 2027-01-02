import { LocalizationProvider } from "@/app/lib/localization/client";
import common from "@/app/lib/localization/dictionaries/en/common.json";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("@/app/auth/actions", () => ({ signOut: vi.fn() }));
import { ProfileDropdown } from "./ProfileDropdown";

it("shows the account name and server link, and closes with Escape restoring focus", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<LocalizationProvider locale="en" messages={{ common }}><ProfileDropdown accountName="Andrew" /></LocalizationProvider>));
        const trigger = container.querySelector("button")!;
        expect(trigger.getAttribute("aria-label")).toBe("Account menu for Andrew");
        await act(async () => trigger.click());
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        expect(container.querySelector('a[href="/servers"]')?.textContent).toBe("My Servers");
        expect(container.querySelector('a[href="/admin"]')).toBeNull();
        expect(container.textContent).toContain("Sign out");
        expect(container.textContent).not.toContain("Link account");
        const sent = vi.spyOn(Storage.prototype, "setItem");
        try {
            await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
            expect(sent).toHaveBeenCalledWith("clear-private-views", "1");
            expect(localStorage.getItem("clear-private-views")).toBeNull();
        } finally { sent.mockRestore(); }
        await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(trigger);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it("shows the admin link for administrators", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<LocalizationProvider locale="en" messages={{ common }}><ProfileDropdown accountName="Andrew" isAdmin /></LocalizationProvider>));
        await act(async () => container.querySelector("button")!.click());
        expect(container.querySelector('a[href="/admin"]')?.textContent).toContain("Admin");
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
