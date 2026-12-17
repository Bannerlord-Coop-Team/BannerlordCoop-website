import { LocalizationProvider } from "@/app/lib/localization/client";
import common from "@/app/lib/localization/dictionaries/en/common.json";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { V2ActivateState } from "@/app/lib/nightly/v2-flows";
import { V2Activation, type V2ClaimAction, type V2DeclineAction } from "./V2Activation";

const DEVICE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

/** Mounts a component in a fresh act-enabled container. */
async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<LocalizationProvider locale="en" messages={{ common }}>{element}</LocalizationProvider>));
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

it("an unfunded account's approval turns into the sponsor-code form and the decline action for the pending device", async () => {
    const approve = vi.fn(async (_state: V2ActivateState, form: FormData): Promise<V2ActivateState> => {
        expect(form.get("user_code")).toBe("ABCD-EF23");
        return { kind: "needs-sponsor", deviceId: DEVICE_ID, previousSponsorRevoked: true };
    });
    const claim = vi.fn<V2ClaimAction>(async () => ({ error: "That sponsor has no open seats left." }));
    const decline = vi.fn<V2DeclineAction>(async () => ({ error: null }));
    const view = await mount(<V2Activation userCode="ABCD-EF23" approve={approve} claim={claim} decline={decline} />);

    await submit(view.querySelector("form")!);
    expect(approve).toHaveBeenCalledOnce();
    expect(view.textContent).toContain("no longer has a membership");
    expect(view.querySelector('a[href="/account"]')).not.toBeNull();

    view.querySelector<HTMLInputElement>("#sponsor-code")!.value = "AB2C-DEF3-GH45";
    const [claimForm, declineForm] = view.querySelectorAll("form");
    await submit(claimForm);
    expect(claim.mock.calls[0][0]).toBe(DEVICE_ID);
    expect(claim.mock.calls[0][2].get("sponsor_code")).toBe("AB2C-DEF3-GH45");
    expect(view.querySelector('[role="alert"]')?.textContent).toContain("That sponsor has no open seats left.");

    expect(declineForm.textContent).toContain("I don\u2019t have a sponsor");
    await submit(declineForm);
    expect(decline.mock.calls[0][0]).toBe(DEVICE_ID);
});
