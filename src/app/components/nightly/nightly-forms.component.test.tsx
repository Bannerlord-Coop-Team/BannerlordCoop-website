import { readFileSync } from "node:fs";
import { LocalizationProvider } from "@/app/lib/localization/client";
import common from "@/app/lib/localization/dictionaries/en/common.json";
import { locales, type Locale } from "@/app/lib/localization/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { GENERIC_ERROR_MESSAGE } from "@/app/lib/nightly/messages";
import type { ClaimFormState, CreateCodeState, RemoveSeatState } from "@/app/lib/nightly/flows";
import { SponsorClaimForm } from "./SponsorClaimForm";
import { SponsorPortal } from "./SponsorPortal";
import { V2Activation } from "./V2Activation";
import { V2SponsorPortal } from "./V2SponsorPortal";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

/** Mounts a component in a fresh act-enabled container. */
async function mount(element: React.ReactElement, locale: Locale = "en", dictionary = common): Promise<HTMLDivElement> {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<LocalizationProvider locale={locale} messages={{ common: dictionary }}>{element}</LocalizationProvider>));
    return container;
}

/** Submits a form the way a click on its submit button would. */
async function submit(form: HTMLFormElement): Promise<void> {
    await act(async () => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
}

afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    container?.remove();
    root = null;
    container = null;
});

it("counts reservations, preserves an over-limit pool and submits only the selected handle", async () => {
    const handle = "seat-" + "a".repeat(64);
    const seats = Array.from({ length: 11 }, (_, index) => ({
        accountId: index === 0 ? handle : String(index), label: `Seat ${index}`, createdAt: null,
    }));
    const removeSeat = vi.fn(async (id: string) => ({ error: id ? null : "Missing seat" }));
    const view = await mount(<V2SponsorPortal data={{ seats, seatLimit: 10, discordLinked: true }}
        createCode={vi.fn()} removeSeat={removeSeat} />);
    expect(view.querySelectorAll("li")).toHaveLength(11);
    expect(view.textContent).toContain("Everyone listed keeps access");
    expect(view.textContent).toContain("removing one entry leaves their other seat active");
    await submit(view.querySelector("li form")!);
    expect(removeSeat.mock.calls[0]?.[0]).toBe(handle);
});

it("lets a friend link Discord and recheck the same installer without spending another seat", async () => {
    const approve = vi.fn(async () => ({ kind: "needs-sponsor" as const, deviceId: "device", previousSponsorRevoked: false }));
    const claim = vi.fn();
    const view = await mount(<V2Activation userCode="installer" approve={approve} claim={claim} decline={vi.fn()} />);
    await submit(view.querySelector("form")!);
    expect(view.querySelector('a[href="/account"]')?.getAttribute("target")).toBe("_blank");
    const retry = [...view.querySelectorAll("form")].find((form) => form.textContent?.includes("Check access again"));
    await submit(retry!);
    expect(approve).toHaveBeenCalledTimes(2);
    expect(claim).not.toHaveBeenCalled();
});

it.each(locales)("shows localized inline generic Nightly ticket guidance in %s", async locale => {
    const dictionary = JSON.parse(readFileSync(`src/app/lib/localization/dictionaries/${locale}/common.json`, "utf8")) as typeof common;
    const view = await mount(<SponsorClaimForm action={async () => ({ error: GENERIC_ERROR_MESSAGE })} />, locale, dictionary);
    view.querySelector<HTMLInputElement>("#sponsor-code")!.value = "AB2C-DEF3-GH45";
    await submit(view.querySelector("form")!);
    const alert = view.querySelector('[role="alert"]');
    const link = alert?.querySelector("a");
    expect(dictionary["nightly.support.ticket"]).toContain("{supportLink}");
    expect(alert?.textContent).toBe(`${GENERIC_ERROR_MESSAGE} ${dictionary["nightly.support.ticket"].replace("{supportLink}", dictionary["support.discord"])}`);
    expect(link?.textContent).toBe(dictionary["support.discord"]);
    expect(link?.getAttribute("href")).toBe("https://discord.gg/5vJzfz5Zzy");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
});

it("claim form submits the sponsor code and shows the mapped error inline", async () => {
    const action = vi.fn(async (_state: ClaimFormState, form: FormData): Promise<ClaimFormState> => {
        expect(form.get("sponsor_code")).toBe("AB2C-DEF3-GH45");
        return { error: "That sponsor code is not valid." };
    });
    const view = await mount(<SponsorClaimForm action={action} />);
    const input = view.querySelector<HTMLInputElement>("#sponsor-code")!;
    expect(input.name).toBe("sponsor_code");
    expect(input.required).toBe(true);
    expect(input.maxLength).toBe(128);
    expect(view.querySelector('label[for="sponsor-code"]')?.textContent).toContain("sponsor code");
    expect(view.querySelector('[role="alert"]')).toBeNull();

    input.value = "AB2C-DEF3-GH45";
    await submit(view.querySelector("form")!);

    expect(action).toHaveBeenCalledTimes(1);
    expect(view.querySelector('[role="alert"]')?.textContent).toBe("That sponsor code is not valid.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
});

it("portal lists seats with a count, and removes a seat by its Discord id", async () => {
    const createCode = vi.fn(async (): Promise<CreateCodeState> => ({ code: null, error: null }));
    const removeSeat = vi.fn(async (_state: RemoveSeatState, form: FormData): Promise<RemoveSeatState> => {
        expect(form.get("discord_user_id")).toBe("223456789012345678");
        return { error: "That sponsored account could not be removed. Reload the page and try again." };
    });
    const view = await mount(
        <SponsorPortal
            data={{ seats: [
                { discordUserId: "123456789012345678", createdAt: new Date("2026-11-01T10:00:00Z") },
                { discordUserId: "223456789012345678", createdAt: null },
            ] }}
            createCode={createCode}
            removeSeat={removeSeat}
        />,
    );
    expect(view.querySelector('[aria-label="2 of 10 seats used"]')).not.toBeNull();
    expect(view.textContent).toContain("8 open");
    expect(view.textContent).toContain("Create a new code");
    expect(view.textContent).toContain("Added Nov 1, 2026");
    const seats = [...view.querySelectorAll("li")];
    expect(seats.map((seat) => seat.querySelector("code")?.textContent)).toEqual(["123456789012345678", "223456789012345678"]);

    await submit(seats[1]!.querySelector("form")!);

    expect(removeSeat).toHaveBeenCalledTimes(1);
    expect(createCode).not.toHaveBeenCalled();
    expect(seats[1]!.querySelector('[role="alert"]')?.textContent).toContain("could not be removed");
    expect(seats[0]!.querySelector('[role="alert"]')).toBeNull();
});

it("portal creates a sponsor code and shows it once, or the error", async () => {
    const createCode = vi.fn()
        .mockResolvedValueOnce({ code: "AB2C-DEF3-GH45", error: null })
        .mockResolvedValueOnce({ code: null, error: "A Staff, Tester, Patreon, Boosty, or Afdian role is required." });
    const view = await mount(<SponsorPortal data={{ seats: [] }} createCode={createCode} removeSeat={vi.fn()} />);
    expect(view.textContent).toContain("No seats claimed yet.");
    expect(view.textContent).toContain("10 open");
    const form = view.querySelector("form")!;
    expect(form.textContent).toContain("Create sponsor code");

    await submit(form);
    expect(view.querySelector('[role="status"]')?.textContent).toContain("AB2C-DEF3-GH45");

    await submit(form);
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(view.querySelector('[role="alert"]')?.textContent).toBe("A Staff, Tester, Patreon, Boosty, or Afdian role is required.");
});
