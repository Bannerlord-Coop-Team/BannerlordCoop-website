import { LocalizationProvider } from "@/app/lib/localization/client";
import servers from "@/app/lib/localization/dictionaries/en/servers.json";
import serverCommon from "@/app/lib/localization/dictionaries/en/server-common.json";
import type { Dictionary } from "@/app/lib/localization/types";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerOnboarding } from "./ServerOnboarding";
import { composeOnboarding, EMPTY_MEMBERSHIP } from "@/app/lib/hosting/membership-onboarding";
import { MyServersApiError } from "@/app/lib/hosting/my-servers";
import { onboardingIntentKey, storeOnboardingIntent } from "@/app/servers/onboarding-intent";
import { onboardingRegion, onboardingSummary, onboardingCreated, onboardingRequested, ONBOARDING_TEST_ID } from "../../../../tests/onboarding-fixtures";
import type { OnboardingSummary } from "../../../../supabase/functions/_shared/server-onboarding-contract";
import { HOSTING_CONTINENTS, HOSTING_REGIONS } from "../../../../supabase/functions/_shared/hosting-regions";
const mocks = vi.hoisted(() => ({ request: vi.fn(), availability: vi.fn(), auth: vi.fn(), refresh: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: mocks.auth }));
vi.mock("@/app/lib/hosting/my-servers", async (original) => ({ ...await original<object>(), requestServerOnboarding: mocks.request }));
vi.mock("@/app/lib/hosting/my-servers-server", () => ({ getServerOnboarding: mocks.availability }));
let container: HTMLDivElement; let root: Root;
let dictionary: Dictionary;
beforeEach(() => {
    vi.useFakeTimers(); vi.resetAllMocks(); window.sessionStorage.clear();
    dictionary = servers;
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "account-a" } } }), getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } });
    mocks.request.mockResolvedValue(onboardingCreated());
    mocks.availability.mockResolvedValue(null);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });
/** Renders the real onboarding state machine with its delivered messages. */
async function render(summary: (OnboardingSummary & { supportsServerAccess?: boolean }) | null = onboardingSummary(), userId = "account-a", strict = false, impersonating = false) {
    const session = <LocalizationProvider locale="en" messages={{ servers: dictionary, "server-common": serverCommon }}><ServerOnboarding impersonating={impersonating} summary={summary} userId={userId} /></LocalizationProvider>;
    await act(async () => root.render(strict ? <StrictMode>{session}</StrictMode> : session));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
function button(text: string) {
    const found = [...container.querySelectorAll("button")].find((button) => button.textContent === text);
    expect(found, text).toBeDefined(); return found!;
}
async function click(text: string) { expect(button(text).disabled).toBe(false); await act(async () => button(text).click()); }
async function name(value: string) {
    const input = container.querySelector<HTMLInputElement>("#onboarding-server-name")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** Website regions on one continent, in catalog order. */
function regionsOn(continent: string) { return HOSTING_REGIONS.filter((region) => region.continent === continent).map((region) => region.key); }
/** The English tab label of a continent. */
function continentLabel(continent: string) { return servers[`continent.${continent}` as keyof typeof servers] as string; }
/** The English tab label of the continent a website region belongs to. */
function continentOf(region: string) { return continentLabel(HOSTING_REGIONS.find((entry) => entry.key === region)!.continent); }
async function choose(region: string) {
    await click(continentOf(region));
    await act(async () => container.querySelector<HTMLInputElement>(`input[value="${region}"]`)!.click());
}
async function setup() { await render(); await click("Set up server "); }
function acceptRegionRequest(emailStored = true) {
    mocks.auth.mockResolvedValue({
        auth: { getUser: async () => ({ data: { user: { id: "account-a", email: "owner@example.test", email_confirmed_at: "2026-12-01T08:00:00Z" } } }),
            getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) },
    });
    mocks.request.mockImplementationOnce(async (_token, intent) => ({
        ...onboardingRequested(), request: { ...onboardingRequested().request, requestId: intent.requestId },
        ...(emailStored ? { requesterEmailStored: true } : {}),
    }));
}
function stored(user = "account-a") { const raw = sessionStorage.getItem(onboardingIntentKey(user)); return raw ? JSON.parse(raw) : null; }
function deferred() {
    let resolve!: (value: ReturnType<typeof onboardingCreated>) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<ReturnType<typeof onboardingCreated>>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
// Text includes the literal space before the decorative arrow in JSX.
describe("ServerOnboarding real component and server-action recovery", () => {
    it("explains that region capacity does not guarantee release availability", async () => {
        await setup();
        const dialog = container.querySelector("dialog")!;
        expect(dialog.textContent).toContain("Release availability is checked when you create a server. Nightly Release may be temporarily paused even when a region has capacity.");
        expect(dialog.querySelector('input[name="release-channel"][value="stable"]')).not.toBeNull();
        expect(dialog.querySelector('input[name="release-channel"][value="nightly"]')).not.toBeNull();
        expect(mocks.request).not.toHaveBeenCalled();
    });
    it("offers only backend-authorized unused allocation and fails safely for unknown or unavailable summary", async () => {
        await render(); expect(container.textContent).toContain("You have a server available"); expect(container.textContent).not.toContain("Patreon");
        for (const summary of [null, { ...onboardingSummary(), unavailableReason: "provisioning_paused" as const }, { ...onboardingSummary(), eligibility: { eligible: false, reason: "no_grant" as const, granted: 0, used: 0, remaining: 0 } }, { ...onboardingSummary(), eligibility: { eligible: false, reason: "quota_exhausted" as const, granted: 1, used: 1, remaining: 0 } }]) {
            await render(summary); expect(container.textContent).not.toContain("You have a server available"); expect(container.textContent).not.toContain("Set up server");
        }
        expect(mocks.request).not.toHaveBeenCalled();
    });
    it("groups regions into accessible continent tabs and disables coming-soon continents", async () => {
        await setup();
        const regions = () => [...container.querySelectorAll<HTMLInputElement>('input[name="region"]')].map((input) => input.value);
        const enabled = HOSTING_CONTINENTS.filter((id) => regionsOn(id).length > 0);
        expect(regions()).toEqual(regionsOn(enabled[0]));
        for (const id of HOSTING_CONTINENTS.filter((id) => !enabled.includes(id))) expect(button(`${continentLabel(id)}Coming soon`).disabled).toBe(true);
        await click(continentLabel(enabled[1]));
        expect(regions()).toEqual(regionsOn(enabled[1]));
        expect(container.querySelector<HTMLInputElement>('input[name="region"]:checked')?.value).toBe(regionsOn(enabled[1])[0]);
        expect(button(continentLabel(enabled[1])).getAttribute("aria-selected")).toBe("true");
        await act(async () => button(continentLabel(enabled[1])).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        const next = enabled[2 % enabled.length];
        expect(regions()).toEqual(regionsOn(next));
        expect(document.activeElement).toBe(button(continentLabel(next)));
        expect(container.querySelector<HTMLInputElement>('input[name="region"]:checked')?.value).toBe(regionsOn(next)[0]);
        expect(mocks.request).not.toHaveBeenCalled();
    });
    it("explains the release cadence when a release option is hovered or focused", async () => {
        await setup();
        const descriptions = {
            stable: "Released to Steam every 1–4 weeks.",
            nightly: "Released every night to supporters and testers.",
        } as const;
        for (const [channel, description] of Object.entries(descriptions)) {
            const input = container.querySelector<HTMLInputElement>(`input[value="${channel}"]`)!;
            const option = input.closest("label")!;
            // A native title would show a second, browser-drawn tooltip under the styled one.
            expect(option.hasAttribute("title")).toBe(false);
            expect(input.getAttribute("aria-describedby")).toBe(`release-${channel}-description`);
            expect(container.querySelector(`#release-${channel}-description`)?.textContent).toContain(description);
        }
    });
    it("offers only stored-catalog regions the website knows, in stored order, and disables emptied continents", async () => {
        const summary = onboardingSummary();
        summary.regions = [{ region: "atlantis", available: true, request: null }, onboardingRegion(summary, "poland"),
            { ...onboardingRegion(summary, "germany"), available: true }];
        await render(summary); await click("Set up server ");
        const regions = () => [...container.querySelectorAll<HTMLInputElement>('input[name="region"]')].map((input) => input.value);
        expect(button("North AmericaComing soon").disabled).toBe(true);
        expect(button("Europe").getAttribute("aria-selected")).toBe("true");
        expect(regions()).toEqual(["poland", "germany"]);
        expect(container.querySelector<HTMLInputElement>('input[name="region"]:checked')?.value).toBe("poland");
        expect(container.textContent).not.toContain("Atlantis");
        await choose("germany"); await name("My Campaign"); await click("Create server");
        expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "create-server", region: "germany" });
    });
    it("offers Discard for a retained intent in a removed region only after a retry fails transiently", async () => {
        const original = { action: "request-region", region: "spain", requestId: ONBOARDING_TEST_ID } as const;
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), original);
        mocks.request.mockRejectedValueOnce(new Error("lost"));
        await render();
        expect(container.textContent).toContain("A pending region request in Spain needs confirmation.");
        expect(container.textContent).toContain("Spain is no longer offered.");
        expect(container.textContent).not.toContain("Discard pending request");
        await click("Retry pending request");
        expect(mocks.request.mock.calls[0][1]).toEqual(original); expect(stored()).toEqual(original);
        await click("Discard pending request");
        expect(stored()).toBeNull(); expect(container.textContent).not.toContain("Retry pending request");
        expect(button("Set up server ").disabled).toBe(false);
    });
    it("clears a retained intent in a removed region when the control plane rejects the key", async () => {
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), { action: "request-region", region: "spain", requestId: ONBOARDING_TEST_ID });
        mocks.request.mockRejectedValueOnce(new MyServersApiError("invalid_region", "Unknown region", false));
        await render();
        await click("Retry pending request");
        expect(stored()).toBeNull();
        expect(container.textContent).toContain("That region is no longer offered, so nothing was created or requested.");
        expect(container.textContent).not.toContain("Discard pending request");
    });
    it("offers no discard for a retained intent the stored catalog still offers", async () => {
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), { action: "request-region", region: "france", requestId: ONBOARDING_TEST_ID });
        await render();
        expect(container.textContent).toContain("Retry pending request");
        expect(container.textContent).not.toContain("Discard pending request");
    });
    it("shows visible pending feedback while refreshing availability", async () => {
        await setup();
        const refresh = button("Refresh availability");
        await act(() => { refresh.click(); });
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
        expect(refresh.disabled).toBe(true);
        expect(refresh.getAttribute("aria-busy")).toBe("true");
        expect(refresh.querySelector("svg")).not.toBeNull();
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        expect(refresh.disabled).toBe(false);
        expect(refresh.getAttribute("aria-busy")).toBe("false");
    });
    it("retains Nightly selection across an uncertain response and exact retry", async () => {
        mocks.request.mockRejectedValueOnce(new Error("response lost"));
        await setup(); await name("My Campaign"); await act(async () => container.querySelector<HTMLInputElement>('input[value="nightly"]')!.click()); await click("Create server");
        const original = stored();
        expect(original.releaseChannel).toBe("nightly");
        expect(container.querySelector('input[value="nightly"]')?.matches(":disabled")).toBe(true);
        mocks.request.mockResolvedValueOnce({ ...onboardingCreated(), releaseChannel: "nightly" });
        await click("Retry pending request");
        expect(mocks.request.mock.calls[1][1]).toEqual(original);
        expect(container.textContent).toContain("Nightly Release · maintenance");
        expect(stored()).toBeNull();
    });
    it("keeps the old create request without an advertised choice and defaults supported creation to private", async () => {
        await setup();
        expect(container.querySelector('input[name="server-access"]')).toBeNull();
        await render({ ...onboardingSummary(), supportsServerAccess: true });
        expect(container.querySelector<HTMLInputElement>('input[name="server-access"]:checked')?.value).toBe("private");
        await name("My Campaign");
        await click("Create server");
        expect(mocks.request.mock.calls[0][1]).not.toHaveProperty("access");
    });
    it("hides public creation in View as and sends the usual private request", async () => {
        await render({ ...onboardingSummary(), supportsServerAccess: true }, "account-a", false, true);
        await click("Set up server ");
        expect(container.querySelector('input[name="server-access"]')).toBeNull();
        await name("My Campaign");
        await click("Create server");
        expect(mocks.request.mock.calls[0][1]).not.toHaveProperty("access");
    });
    it("lets the owner choose Private after an old Edge definitively refuses Public", async () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        mocks.request.mockRejectedValueOnce(new MyServersApiError("invalid_request", "Invalid", false, undefined, true, null, 400));
        await render({ ...onboardingSummary(), supportsServerAccess: true });
        await click("Set up server ");
        await name("My Campaign");
        await act(async () => container.querySelector<HTMLInputElement>('input[name="server-access"][value="public"]')!.click());
        await click("Create server");
        expect(stored()).toBeNull();
        expect(container.textContent).toContain("Choose Private");
        await act(async () => container.querySelector<HTMLInputElement>('input[name="server-access"][value="private"]')!.click());
        await click("Create server");
        expect(mocks.request.mock.calls[1][1]).not.toHaveProperty("access");
        expect(mocks.request.mock.calls[1][1].requestId).not.toBe(mocks.request.mock.calls[0][1].requestId);
    });
    it("keeps a lost Public create through rollback and later refusals until the original receipt arrives", async () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        mocks.request.mockRejectedValueOnce(new Error("response lost"))
            .mockRejectedValueOnce(new MyServersApiError("invalid_request", "Invalid", false, undefined, true, null, 400))
            .mockRejectedValueOnce(new MyServersApiError("invalid_region", "Removed", false));
        await render({ ...onboardingSummary(), supportsServerAccess: true });
        await click("Set up server ");
        await name("My Campaign");
        await act(async () => container.querySelector<HTMLInputElement>('input[name="server-access"][value="public"]')!.click());
        await click("Create server");
        const original = stored();
        await click("Retry pending request");
        expect(stored()).toEqual(original);
        expect(container.textContent).not.toContain("Choose Private");
        expect(container.textContent).toContain("outcome is unconfirmed");
        expect(button("Create server").disabled).toBe(true);
        expect(container.querySelector('a[href="#my-servers"]')?.textContent).toBe("My Servers");
        await act(async () => root.unmount()); root = createRoot(container);
        await render({ ...onboardingSummary(), regions: [] });
        await click("Retry pending request");
        expect(stored()).toEqual(original);
        expect(container.textContent).not.toContain("Discard pending request");
        expect(button("Set up server ").disabled).toBe(true);
        await click("Retry pending request");
        for (const call of mocks.request.mock.calls) expect(call[1]).toEqual(original);
        expect(stored()).toBeNull();
        expect(container.textContent).toContain("Server assigned");
    });
    it("requires consent before persisting a public create and keeps its access on exact retries", async () => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        await render({ ...onboardingSummary(), supportsServerAccess: true });
        await click("Set up server ");
        await name("My Campaign");
        await act(async () => container.querySelector<HTMLInputElement>('input[name="server-access"][value="public"]')!.click());
        await click("Create server");
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining("play in the campaign"));
        expect(stored()).toBeNull();
        expect(mocks.request).not.toHaveBeenCalled();
        confirm.mockReturnValue(true);
        mocks.request.mockRejectedValueOnce(new Error("offline"));
        await click("Create server");
        const original = mocks.request.mock.calls[0][1];
        expect(original.access).toBe("public");
        expect(stored()).toEqual(original);
        await click(servers["onboarding.retry"]);
        expect(mocks.request.mock.calls[1][1]).toEqual(original);
    });
    it("validates normalized name, submits once, reports assigned not running and refreshes real inventory", async () => {
        await setup(); expect(container.querySelectorAll('input[name="region"]')).toHaveLength(2);
        expect(container.querySelector<HTMLInputElement>('input[value="stable"]')?.checked).toBe(true);
        expect(container.textContent).not.toContain("Capacity is advisory");
        await name("!bad"); await click("Create server"); expect(mocks.request).not.toHaveBeenCalled(); expect(container.querySelector('[role="alert"]')?.textContent).toContain("3–48");
        await name("  My   Campaign  ");
        const submit = button("Create server");
        await act(async () => { submit.click(); submit.click(); });
        expect(mocks.request).toHaveBeenCalledTimes(1);
        expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "create-server", displayName: "My Campaign", region: "us-west", releaseChannel: "stable" });
        expect(mocks.request.mock.calls[0][1]).not.toHaveProperty("access");
        expect(stored()).toBeNull(); expect(container.textContent).toContain("Server assigned"); expect(container.textContent).toContain("While your server will be available in the site immediately"); expect(container.textContent).not.toContain("Setup does not start the server");
        expect(container.textContent).not.toContain("Discord owner controls");
        expect(container.textContent).not.toContain("Refresh status and My Servers");
        expect(container.querySelector("a")?.getAttribute("href")).toBe(`/servers/${ONBOARDING_TEST_ID}`);
        expect(mocks.refresh).toHaveBeenCalled();
    });
    it("requests a full region without a name and shows the saved request on reload", async () => {
        acceptRegionRequest(); await setup(); await choose("france");
        expect(container.textContent).toContain("France is full. You can request it without using your server allowance.");
        await click("Request region");
        expect(mocks.request.mock.calls[0][1]).toEqual({ action: "request-region", region: "france", requestId: expect.any(String) });
        expect(stored()).toBeNull(); expect(container.textContent).toContain("Region request confirmed");
        expect(container.textContent).toContain("Your request for France is saved. We’ll email you when capacity opens there.");
        expect(container.textContent).not.toContain("Choose US-East");
        expect(button("Refresh availability").disabled).toBe(false);
        await click("Done"); const summary = onboardingSummary(); onboardingRegion(summary, "france").request = onboardingRequested().request;
        mocks.availability.mockResolvedValueOnce(summary);
        await click("Refresh availability"); await click("Set up server "); await choose("france");
        expect(container.textContent).toContain("Full · Requested");
        expect(container.textContent).toContain("Your request for France is saved. Check back for availability, or create a General Help ticket in our Discord.");
        expect(container.querySelector('a[href="https://discord.gg/5vJzfz5Zzy"]')).not.toBeNull();
        expect(container.textContent).not.toContain("We’ll email you");
        expect(button("Region requested").disabled).toBe(true);
        await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
        await click("Choose US-East");
        expect(mocks.request).toHaveBeenCalledTimes(1);
        const alternative = container.querySelector<HTMLInputElement>('input[value="us-east"]');
        expect(alternative?.checked).toBe(true);
        expect(document.activeElement).toBe(alternative);
        expect(button("Create server").disabled).toBe(false);
    });
    it("keeps an availability snapshot delivered during a pending save out of the receipt", async () => {
        let finish!: () => void;
        const save = new Promise<void>(resolve => { finish = resolve; });
        mocks.request.mockImplementationOnce(async (_token, intent) => {
            await save;
            return { ...onboardingRequested(), request: { ...onboardingRequested().request, requestId: intent.requestId } };
        });
        await setup(); await choose("france");
        await click("Request region");
        const duringSave = onboardingSummary();
        await render(duringSave);
        expect(mocks.availability).not.toHaveBeenCalled();
        await act(async () => finish());
        expect(container.textContent).toContain("Region request confirmed");
        expect(container.textContent).not.toContain("Choose US-East");
        await render(onboardingSummary());
        expect(container.textContent).not.toContain("Choose US-East");
        expect(mocks.availability).toHaveBeenCalledExactlyOnceWith("synthetic-token");
    });
    it("keeps refresh available when the post-save read is paused and restores setup on a later directory refresh", async () => {
        acceptRegionRequest();
        mocks.availability.mockResolvedValueOnce({ ...onboardingSummary(), unavailableReason: "provisioning_paused" });
        await setup(); await choose("france");
        await click("Request region");
        expect(button("Refresh availability").disabled).toBe(false);
        expect(container.textContent).not.toContain("Choose US-East");
        await click("Done");
        expect(button("Refresh availability").disabled).toBe(false);

        const recovered = onboardingSummary();
        onboardingRegion(recovered, "france").request = onboardingRequested().request;
        await render(recovered);
        expect(container.textContent).not.toContain("Choose US-East");
        await click("Set up server ");
        expect(button("Create server").disabled).toBe(false);
    });
    it("continues from the request receipt with the closest available region selected", async () => {
        const summary = onboardingSummary();
        onboardingRegion(summary, "germany").available = true;
        onboardingRegion(summary, "united-kingdom").available = true;
        let finishRead!: (value: OnboardingSummary) => void;
        mocks.availability.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        acceptRegionRequest();
        await render(summary); await click("Set up server "); await choose("france");
        await name("My Campaign"); await click("Request region");
        expect(container.textContent).toContain("Region request confirmed");
        expect(container.textContent).not.toContain("Choose United Kingdom");
        expect(mocks.request).toHaveBeenCalledTimes(1);

        await act(async () => finishRead({ ...summary, regions: summary.regions.map(region => {
            if (region.region === "france") return { ...region, request: onboardingRequested().request };
            return region.region === "united-kingdom" ? { ...region, available: false } : region;
        }) }));
        expect(container.textContent).toContain("Set up a server now in the closest region with capacity.");
        expect(container.textContent).not.toContain("Choose United Kingdom");
        await click("Choose Germany");
        const alternative = container.querySelector<HTMLInputElement>('input[value="germany"]');
        expect(alternative?.checked).toBe(true);
        expect(document.activeElement).toBe(alternative);
        mocks.request.mockResolvedValueOnce({ ...onboardingCreated(), region: "germany" });
        await click("Create server");
        expect(mocks.request.mock.calls[1][1]).toMatchObject({ action: "create-server", region: "germany", displayName: "My Campaign" });
    });
    it("offers support after a request without a verified email and shows when no alternative is available", async () => {
        const summary = onboardingSummary();
        for (const region of summary.regions) region.available = false;
        summary.regions.push({ region: "spain", available: true, request: null });
        acceptRegionRequest(false);
        await render(summary); await click("Set up server "); await choose("france");
        expect(container.textContent).toContain("You can request it without using your server allowance.");
        expect(container.textContent).toContain("No other regions are available for setup right now.");
        await click("Request region");
        expect(container.textContent).not.toContain("We’ll email you");
        expect(container.textContent).toContain("General Help ticket in our Discord");
        mocks.availability.mockResolvedValueOnce({ ...summary });
        await click("Refresh availability");
        expect(container.textContent).toContain("No other regions are available for setup right now.");
        expect([...container.querySelectorAll("button")].some((control) => control.textContent?.startsWith("Choose "))).toBe(false);
    });
    it("requires explicit confirmation before replacing another pending region request", async () => {
        const summary = onboardingSummary();
        onboardingRegion(summary, "france").request = onboardingRequested().request;
        await render(summary); await click("Set up server "); await choose("germany");
        await click("Request region");
        expect(mocks.request).not.toHaveBeenCalled();
        expect(container.textContent).toContain("Requesting Germany will dismiss that request and replace it with this one.");
        expect(button("Dismiss France request and request Germany").disabled).toBe(false);
        await click("Dismiss France request and request Germany");
        expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "request-region", region: "germany" });
    });
    it("confirms before replacing a pending request for a region the website no longer offers", async () => {
        const summary = onboardingSummary();
        summary.otherRequests = [{ ...onboardingRequested().request, region: "spain" }];
        await render(summary); await click("Set up server "); await choose("germany");
        await click("Request region");
        expect(mocks.request).not.toHaveBeenCalled();
        expect(container.textContent).toContain("Requesting Germany will dismiss that request and replace it with this one.");
        await click("Dismiss Spain request and request Germany");
        expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "request-region", region: "germany" });
    });
    it("allows creation after capacity returns even with an older region request", async () => {
        const summary = onboardingSummary(); onboardingRegion(summary, "us-east").available = false;
        onboardingRegion(summary, "us-east").request = { ...onboardingRequested().request, region: "us-east" };
        await render(summary); await click("Set up server "); await choose("us-east"); await name("My Campaign");
        expect(button("Region requested").disabled).toBe(true);
        const refreshed = { ...summary, regions: summary.regions.map((region) => ({ ...region, available: true })) };
        await render(refreshed);
        expect(button("Create server").disabled).toBe(false);
        expect(container.textContent).not.toContain("is saved");
        mocks.request.mockResolvedValueOnce({ ...onboardingCreated(), region: "us-east" });
        await click("Create server");
        expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "create-server", region: "us-east" });
    });
    it.each(["request_conflict", "rate_limited", "server_not_found", "invalid_response"])("retains uncertain create through reload, consumed entitlement and %s, then exact replay", async (code) => {
        mocks.request.mockRejectedValueOnce(new Error("lost after commit")); await setup(); await name("My Campaign"); await click("Create server");
        const original = mocks.request.mock.calls[0][1]; expect(stored()).toEqual(original);
        await act(async () => root.unmount()); root = createRoot(container);
        const consumed = onboardingSummary(); consumed.eligibility = { eligible: false, reason: "quota_exhausted", granted: 1, used: 1, remaining: 0 };
        await render(consumed); mocks.request.mockRejectedValueOnce(new MyServersApiError(code, "Rejected", false));
        await click("Retry pending request"); expect(stored()).toEqual(original);
        await render(null); mocks.request.mockResolvedValueOnce(onboardingCreated()); await click("Retry pending request");
        for (const call of mocks.request.mock.calls) expect(call[1]).toEqual(original);
        expect(stored()).toBeNull(); expect(container.textContent).toContain("Server assigned");
    });
    it("recovers an uncertain region request with its original UUID and account", async () => {
        const original = { action: "request-region", region: "france", requestId: ONBOARDING_TEST_ID } as const;
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), original);
        mocks.request.mockRejectedValueOnce(new Error("lost")); await render(); await click("Retry pending request");
        expect(stored()).toEqual(original);
        mocks.auth.mockResolvedValueOnce({ auth: { getUser: async () => ({ data: { user: { id: "account-b" } } }), getSession: async () => ({ data: { session: { access_token: "other-account" } } }) } });
        await click("Retry pending request"); expect(mocks.request).toHaveBeenCalledTimes(1); expect(stored()).toEqual(original);
        await render(onboardingSummary(), "account-b"); expect(container.textContent).not.toContain("Retry pending request"); expect(stored("account-a")).toEqual(original);
        await render(null, "account-a"); mocks.request.mockResolvedValueOnce(onboardingRequested()); await click("Retry pending request");
        expect(mocks.request.mock.calls[1][1]).toEqual(original); expect(stored()).toBeNull();
    });
    it.each(["capacity_unavailable", "capacity_available", "quota_exhausted"])("terminal %s releases intent but requires a fresh snapshot before choosing again", async (code) => {
        mocks.request.mockRejectedValueOnce(new MyServersApiError(code, "race")); await setup(); await name("My Campaign"); await click("Create server");
        expect(stored()).toBeNull(); expect(container.textContent).toContain("No change was made"); expect(button("Create server").disabled).toBe(true);
        await render(onboardingSummary()); expect(button("Create server").disabled).toBe(false);
    });
    it.each(["Escape", "Close"])("closing pending dialog via %s restores fallback focus without cancelling or resubmitting", async (dismiss) => {
        let resolve!: (value: unknown) => void;
        mocks.request.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
        await render(); button("Set up server ").focus(); await click("Set up server ");
        await name("My Campaign"); await click("Create server"); const original = stored(); expect(original).not.toBeNull();
        expect(button("Set up server ").disabled).toBe(true);
        if (dismiss === "Escape") await act(async () => container.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })));
        else await click("Close (request continues)");
        expect(container.querySelector("dialog")).toBeNull(); expect(document.activeElement).toBe(container.firstElementChild);
        expect(button("Confirming request…").disabled).toBe(true); expect(stored()).toEqual(original); expect(mocks.request).toHaveBeenCalledTimes(1);
        await act(async () => resolve(onboardingCreated())); expect(container.textContent).toContain("Server assigned"); expect(stored()).toBeNull();
        expect(mocks.request).toHaveBeenCalledTimes(1);
    });
    it.each(["Escape", "Close"])("closing uncertain dialog via %s restores fallback focus and preserves exact retry", async (dismiss) => {
        mocks.request.mockRejectedValueOnce(new Error("lost after possible commit"));
        await render(); button("Set up server ").focus(); await click("Set up server ");
        await name("My Campaign"); await click("Create server"); const original = stored(); expect(original).not.toBeNull();
        expect(button("Set up server ").disabled).toBe(true);
        if (dismiss === "Escape") await act(async () => container.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })));
        else await click("Close");
        expect(container.querySelector("dialog")).toBeNull(); expect(document.activeElement).toBe(container.firstElementChild);
        expect(stored()).toEqual(original); expect(mocks.request).toHaveBeenCalledTimes(1);
        await click("Retry pending request"); expect(mocks.request).toHaveBeenCalledTimes(2);
        expect(mocks.request.mock.calls[1][1]).toEqual(original); expect(stored()).toBeNull();
    });
    it("uses fallback when a connected enabled trigger does not accept focus", async () => {
        await render(); const trigger = button("Set up server "); trigger.focus(); await click("Set up server ");
        vi.spyOn(trigger, "focus").mockImplementation(() => {});
        await click("Close"); expect(document.activeElement).toBe(container.firstElementChild);
        expect(mocks.request).not.toHaveBeenCalled();
    });
    it("native dialog cancels via Escape, restores focus and wraps tab edges", async () => {
        await render(); button("Set up server ").focus(); await click("Set up server ");
        const dialog = container.querySelector("dialog")!; expect(dialog.open).toBe(true); expect(document.activeElement?.id).toBe("onboarding-server-name");
        const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close server setup"]')!;
        close.focus(); await act(async () => close.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
        expect(document.activeElement).toBe(button("Create server"));
        await act(async () => dialog.dispatchEvent(new Event("cancel", { bubbles: false, cancelable: true })));
        expect(container.querySelector("dialog")).toBeNull(); expect(document.activeElement).toBe(button("Set up server ")); expect(mocks.request).not.toHaveBeenCalled();
    });
    it("fails closed on inaccessible or corrupt storage before any mutation", async () => {
        sessionStorage.setItem(onboardingIntentKey("account-a"), "broken"); await render(); expect(button("Set up server ").disabled).toBe(true); expect(container.textContent).toContain("Setup is blocked");
        await render(onboardingSummary(), "account-b");
        const storage = window.sessionStorage;
        vi.spyOn(window, "sessionStorage", "get").mockReturnValue({
            length: storage.length,
            getItem: storage.getItem.bind(storage),
            key: storage.key.bind(storage),
            removeItem: storage.removeItem.bind(storage),
            clear: storage.clear.bind(storage),
            setItem() { throw new Error("denied"); },
        });
        await click("Set up server "); await name("My Campaign"); await click("Create server"); expect(mocks.request).not.toHaveBeenCalled(); expect(container.textContent).toContain("Setup is blocked");
    });
    describe.each([false, true])("session completion authority (StrictMode=%s)", (strict) => {
        it.each(["capacity_unavailable", "success", "uncertain"])("ignores obsolete %s across A-B-A and preserves same-UUID replay after another remount", async (outcome) => {
            const old = deferred(); const retry = deferred(); const replay = deferred();
            mocks.request.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => retry.promise).mockImplementationOnce(() => replay.promise);
            await render(onboardingSummary(), "account-a", strict); await click("Set up server ");
            await name("  My   Campaign  "); await click("Create server");
            const original = stored();
            expect(original).toMatchObject({ action: "create-server", displayName: "My Campaign", region: "us-west" });
            expect(original.requestId).toMatch(/^[0-9a-f-]{36}$/);
            await render(onboardingSummary(), "account-b", strict);
            expect(container.textContent).not.toContain("Retry pending request");
            await render(null, "account-a", strict); await click("Retry pending request");
            expect(mocks.request.mock.calls.map((call) => call[1])).toEqual([original, original]);
            await act(async () => {
                if (outcome === "success") old.resolve(onboardingCreated());
                else old.reject(outcome === "capacity_unavailable" ? new MyServersApiError("capacity_unavailable", "old capacity race") : new Error("old outcome lost"));
            });
            expect(stored()).toEqual(original);
            expect(button("Confirming request…").disabled).toBe(true);
            expect(container.textContent).not.toContain("Server assigned");
            expect(container.textContent).not.toContain("No change was made");
            expect(container.textContent).not.toContain("outcome is unconfirmed");
            expect(mocks.refresh).not.toHaveBeenCalled();
            // A further reload must recover the same UUID even before the retry settles.
            await act(async () => root.unmount()); root = createRoot(container);
            await render(null, "account-a", strict); await click("Retry pending request");
            await act(async () => retry.reject(new Error("newer attempt may have committed")));
            expect(stored()).toEqual(original);
            expect(button("Confirming request…").disabled).toBe(true);
            expect(container.textContent).not.toContain("outcome is unconfirmed");
            expect(mocks.refresh).not.toHaveBeenCalled();
            expect(mocks.request.mock.calls.map((call) => call[1])).toEqual([original, original, original]);
            await act(async () => replay.resolve(onboardingCreated()));
            expect(stored()).toBeNull(); expect(container.textContent).toContain("Server assigned");
            expect(mocks.refresh).toHaveBeenCalledTimes(1);
        });
        it("allows the current session's terminal completion to release its intent", async () => {
            const current = deferred(); mocks.request.mockImplementationOnce(() => current.promise);
            await render(onboardingSummary(), "account-a", strict); await click("Set up server ");
            await name("My Campaign"); await click("Create server"); expect(stored()).not.toBeNull();
            await act(async () => current.reject(new MyServersApiError("capacity_unavailable", "current capacity race")));
            expect(stored()).toBeNull(); expect(container.textContent).toContain("No change was made");
            expect(mocks.refresh).toHaveBeenCalledTimes(1);
        });
    });
    it("current completion still compare-clears only its exact retained intent", async () => {
        const current = deferred(); mocks.request.mockImplementationOnce(() => current.promise);
        await setup(); await name("My Campaign"); await click("Create server");
        const original = stored();
        const newer = { ...original, requestId: ONBOARDING_TEST_ID };
        expect(newer.requestId).not.toBe(original.requestId);
        sessionStorage.removeItem(onboardingIntentKey("account-a"));
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), newer);
        await act(async () => current.resolve(onboardingCreated()));
        expect(stored()).toEqual(newer); expect(container.textContent).toContain("Server assigned");
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });
    it("late response from previous account cannot clear newer retained intent", async () => {
        let resolve!: (value: unknown) => void;
        mocks.request.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
        await setup(); await name("My Campaign"); await click("Create server");
        const original = stored(); await render(onboardingSummary(), "account-b");
        sessionStorage.removeItem(onboardingIntentKey("account-a"));
        const newer = { ...original, requestId: ONBOARDING_TEST_ID };
        storeOnboardingIntent(sessionStorage, onboardingIntentKey("account-a"), newer);
        await act(async () => resolve(onboardingCreated())); expect(stored("account-a")).toEqual(newer);
        expect(container.textContent).not.toContain("Server assigned");
    });
});

it("membership prompts never replace a retained exact-UUID mutation, and associated inventory is not allocation", async () => {
    const candidate = { action: "create-server", displayName: "My Campaign", region: "us-west", requestId: ONBOARDING_TEST_ID } as const;
    storeOnboardingIntent(sessionStorage,onboardingIntentKey("account-a"),candidate);
    const allocation = onboardingSummary(); allocation.sources.administrativeBase=0; allocation.eligibility={eligible:false,reason:"no_grant",granted:0,used:0,remaining:0};
    const summary = composeOnboarding("account-a",null,{version:1,accountId:"account-a",hasDiscord:true,configured:true,verificationPending:false,membership:{...EMPTY_MEMBERSHIP,sync:"not_needed"}},allocation);
    await act(async()=>root.render(<LocalizationProvider locale="en" messages={{ servers, "server-common": serverCommon }}><ServerOnboarding userId="account-a" summary={allocation} websiteSummary={summary} /></LocalizationProvider>));
    await act(async()=>{await vi.advanceTimersByTimeAsync(0);});
    expect(container.textContent).toContain("Retry pending request"); expect(container.textContent).not.toContain("Connect Patreon");
    await click("Retry pending request"); expect(mocks.request.mock.calls[0][1]).toEqual(candidate); expect(stored()).toBeNull();
});

it("localizes region/release presentation, validation and reordered receipts without changing submitted values", async () => {
    dictionary = {
        ...servers,
        "onboarding.closeLabel": "Localized close label", "onboarding.namePlaceholder": "Localized example",
        "onboarding.invalidName": "Localized validation", "region.us-west": "Localized western region",
        "release.nightly": "Localized nightly", "onboarding.receipt": "{region}: assigned {name}; receipt only.",
    };
    await render(); await click("Set up server ");
    expect(container.querySelector('button[aria-label="Localized close label"]')).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>("#onboarding-server-name")?.placeholder).toBe("Localized example");
    expect(container.textContent).toContain("Localized western region");
    expect(container.textContent).toContain("Localized nightly");
    await name("!bad"); await click("Create server");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Localized validation");
    expect(mocks.request).not.toHaveBeenCalled();
    await name("My Campaign");
    await act(async () => container.querySelector<HTMLInputElement>('input[value="nightly"]')!.click());
    mocks.request.mockResolvedValueOnce({ ...onboardingCreated(), releaseChannel: "nightly" });
    await click("Create server");
    expect(mocks.request.mock.calls[0][1]).toMatchObject({ action: "create-server", displayName: "My Campaign", region: "us-west", releaseChannel: "nightly" });
    expect(container.textContent).toContain("Localized western region: assigned My Campaign; receipt only.");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(`/servers/${ONBOARDING_TEST_ID}`);
    expect(stored()).toBeNull();
});
