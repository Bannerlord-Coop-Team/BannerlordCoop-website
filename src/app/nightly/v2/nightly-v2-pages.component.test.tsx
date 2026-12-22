import { LocalizationProvider } from "@/app/lib/localization/client";
import common from "@/app/lib/localization/dictionaries/en/common.json";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { GENERIC_ERROR_MESSAGE } from "@/app/lib/nightly/messages";
import type { NightlyV2Client } from "@/app/lib/nightly/v2-client";

const mocks = vi.hoisted(() => ({
    redirect: vi.fn((location: string) => { throw new Error(`redirect:${location}`); }),
    client: null as Partial<NightlyV2Client> | null,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/app/lib/nightly/v2-server", () => ({ getNightlyV2Client: async () => mocks.client }));
vi.mock("@/app/nightly/v2/activate/actions", () => ({ approveInstaller: vi.fn(), claimV2Seat: vi.fn(), declineInstaller: vi.fn() }));
vi.mock("@/app/nightly/v2/sponsor/actions", () => ({ createV2SponsorCode: vi.fn(), removeV2SponsoredSeat: vi.fn() }));

import V2ActivatePage from "./activate/page";
import V2SponsorPage from "./sponsor/page";

const ACCOUNT_ID = "0d7f5a1e-3c1b-4b8e-9a8e-2f8e1f1c2d3e";

afterEach(() => {
    mocks.client = null;
    vi.clearAllMocks();
});

/** Renders a server page element into a detached DOM node. */
function render(element: React.ReactElement): HTMLDivElement {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<LocalizationProvider locale="en" messages={{ common }}>{element}</LocalizationProvider>);
    return container;
}

/** Wraps search params the way the App Router passes them. */
function params(values: Record<string, string> = {}) {
    return { searchParams: Promise.resolve(values) };
}

it("v2 activate page asks a signed-in account to approve the code and never approves on page load", async () => {
    const approveDevice = vi.fn();
    mocks.client = { approveDevice };
    const view = render(await V2ActivatePage(params({ code: "ABCD-EF23" })));
    expect(view.querySelector<HTMLInputElement>('input[name="user_code"]')?.value).toBe("ABCD-EF23");
    expect(view.querySelector('button[type="submit"]')?.textContent).toContain("Approve installer");
    expect(approveDevice).not.toHaveBeenCalled();

    const invalid = render(await V2ActivatePage(params({ code: "<script>" })));
    expect(invalid.querySelector("form")).toBeNull();
    expect(invalid.querySelector('[role="alert"]')?.textContent).toBe("That installer code is invalid.");
});

it("v2 sponsor page needs sign-in, points an unfunded account to the account page and lists seats by escaped label", async () => {
    await expect(V2SponsorPage()).rejects.toThrow(`redirect:/login?${new URLSearchParams({ next: "/nightly/v2/sponsor" })}`);

    mocks.client = { sponsorPortal: async () => ({ ok: false, status: 403, code: "funding_required" }) };
    const unfunded = render(await V2SponsorPage());
    expect(unfunded.querySelector('[role="alert"]')?.textContent).toContain("Patreon or Boosty membership");
    expect(unfunded.querySelector('a[href="/account"]')).not.toBeNull();

    const seats = [{ accountId: ACCOUNT_ID, label: "<img src=x onerror=alert(1)>", createdAt: null }];
    mocks.client = { sponsorPortal: async () => ({ ok: true, value: { seats, seatLimit: 5 } }) };
    const portal = render(await V2SponsorPage());
    expect(portal.querySelector('[aria-label="1 of 5 seats used"]')).not.toBeNull();
    expect(portal.querySelector("img")).toBeNull();
    expect(portal.querySelector("li strong")?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(portal.querySelector<HTMLInputElement>('input[name="account_id"]')?.value).toBe(ACCOUNT_ID);
    expect(portal.textContent).toContain("A removed friend can use your current code again until you create a new one.");
});

it("v2 sponsor page shows the generic error when the portal reply is unusable", async () => {
    mocks.client = { sponsorPortal: async () => ({ ok: false, status: 502, code: "invalid_response" }) };
    const view = render(await V2SponsorPage());
    expect(view.querySelector('[role="alert"]')?.textContent).toBe(GENERIC_ERROR_MESSAGE);
});
