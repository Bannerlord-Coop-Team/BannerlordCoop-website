import assert from "node:assert/strict";
import test from "node:test";
import type { NightlyFailure } from "./client";
import { GENERIC_ERROR_MESSAGE, INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE } from "./messages";
import type { NightlyV2Client } from "./v2-client";
import {
    activatePageView,
    approveActionResult,
    claimV2ActionResult,
    createV2CodeActionResult,
    declineActionResult,
    loadV2PortalView,
    removeV2SeatActionResult,
} from "./v2-flows";
import { FUNDING_REQUIRED_MESSAGE } from "./v2-messages";

const DEVICE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ACCOUNT_ID = "0d7f5a1e-3c1b-4b8e-9a8e-2f8e1f1c2d3e";
const PORTAL = { seats: [{ accountId: ACCOUNT_ID, label: "Friend", createdAt: null }], seatLimit: 10 };

/** Wraps a redirect location the way the flows return it. */
function redirectTo(location: string) {
    return { redirect: { location, cookies: [] } };
}

/** Builds a signed-in client stub whose methods fail loudly unless a test overrides them. */
function stubClient(overrides: Partial<NightlyV2Client>): NightlyV2Client {
    const unexpected = async (): Promise<never> => { throw new Error("unexpected call"); };
    return {
        approveDevice: unexpected, declineDevice: unexpected, claimSponsorship: unexpected,
        sponsorPortal: unexpected, createSponsorCode: unexpected, removeSeat: unexpected,
        ...overrides,
    };
}

/** Builds a same-origin action request for a signed-in client. */
function signedIn(overrides: Partial<NightlyV2Client>) {
    return { sameOrigin: true, client: stubClient(overrides) };
}

/** Builds a failed client result. */
function fail(status: number, code: string): NightlyFailure {
    return { ok: false, status, code };
}

test("activate page: a bad code is refused, a signed-out visitor signs in and returns with the code, a signed-in one is asked to approve", () => {
    assert.deepEqual(activatePageView({ code: "nope" }, true), { kind: "invalid", message: "That installer code is invalid." });
    assert.deepEqual(activatePageView({ code: ["ABCD-EF23", "ABCD-EF23"] }, true), { kind: "invalid", message: "That installer code is invalid." });
    assert.deepEqual(activatePageView({ code: " abcd-ef23 " }, false), {
        kind: "sign-in", location: `/login?${new URLSearchParams({ next: "/nightly/v2/activate?code=ABCD-EF23" })}`,
    });
    assert.deepEqual(activatePageView({ code: "abcd-ef23" }, true), { kind: "confirm", userCode: "ABCD-EF23" });
});

test("approve: funded and sponsored accounts land on the approved pages, an unfunded one gets the sponsor step", async () => {
    const codes: string[] = [];
    const approved = signedIn({ approveDevice: async (code) => { codes.push(code); return { ok: true, value: { outcome: "approved" } }; } });
    assert.deepEqual(await approveActionResult(approved, "abcd-ef23"), redirectTo("/nightly/approved"));
    assert.deepEqual(codes, ["ABCD-EF23"]);
    const sponsored = signedIn({ approveDevice: async () => ({ ok: true, value: { outcome: "sponsored-approved" } }) });
    assert.deepEqual(await approveActionResult(sponsored, "ABCD-EF23"), redirectTo("/nightly/approved?via=sponsor"));
    const unfunded = signedIn({
        approveDevice: async () => ({ ok: true, value: { outcome: "needs-sponsor", deviceId: DEVICE_ID, previousSponsorRevoked: true } }),
    });
    assert.deepEqual(await approveActionResult(unfunded, "ABCD-EF23"), {
        state: { kind: "needs-sponsor", deviceId: DEVICE_ID, previousSponsorRevoked: true },
    });
});

test("approve: a cross-site post or a bad code never reaches the Edge Function, and a signed-out post signs in first", async () => {
    const untouched = stubClient({});
    assert.deepEqual(await approveActionResult({ sameOrigin: false, client: untouched }, "ABCD-EF23"), {
        state: { kind: "confirm", error: GENERIC_ERROR_MESSAGE },
    });
    assert.deepEqual(await approveActionResult({ sameOrigin: true, client: untouched }, "x"), {
        state: { kind: "confirm", error: "That installer code is invalid." },
    });
    assert.deepEqual(await approveActionResult({ sameOrigin: true, client: null }, "ABCD-EF23"),
        redirectTo(`/login?${new URLSearchParams({ next: "/nightly/v2/activate?code=ABCD-EF23" })}`));
});

test("approve: contract errors show their own message, never a denial for an entitlement outage", async () => {
    const cases: Array<[NightlyFailure, string]> = [
        [fail(400, "expired"), "That installer code has expired."],
        [fail(401, "unauthorized"), "Your website sign-in could not be verified. Sign in again, then retry."],
        [fail(503, "entitlement_unavailable"), "Your memberships could not be checked right now. Try again in a few minutes."],
        [fail(0, "unavailable"), GENERIC_ERROR_MESSAGE],
    ];
    for (const [failure, message] of cases) {
        const request = signedIn({ approveDevice: async () => failure });
        assert.deepEqual(await approveActionResult(request, "ABCD-EF23"), { state: { kind: "confirm", error: message } }, failure.code);
    }
});

test("claim: a valid sponsor code approves the pending device, contract errors stay on the form", async () => {
    const calls: Array<[string, string]> = [];
    const claims = signedIn({ claimSponsorship: async (device, code) => { calls.push([device, code]); return { ok: true, value: null }; } });
    assert.deepEqual(await claimV2ActionResult(claims, DEVICE_ID, " ab2c-def3-gh45 "), redirectTo("/nightly/approved?via=sponsor"));
    assert.deepEqual(calls, [[DEVICE_ID, "AB2C-DEF3-GH45"]]);
    const full = signedIn({ claimSponsorship: async () => fail(409, "seats_full") });
    assert.deepEqual(await claimV2ActionResult(full, DEVICE_ID, "AB2C-DEF3-GH45"), { state: { error: "That sponsor has no open seats left." } });
    assert.deepEqual(await claimV2ActionResult(signedIn({}), "<bad id>", "AB2C-DEF3-GH45"), { state: { error: GENERIC_ERROR_MESSAGE } });
});

test("decline: the pending device is declined and the account sees what to link; an expired device says so", async () => {
    const declined: string[] = [];
    const request = signedIn({ declineDevice: async (device) => { declined.push(device); return { ok: true, value: null }; } });
    assert.deepEqual(await declineActionResult(request, DEVICE_ID), redirectTo("/nightly/v2/declined"));
    assert.deepEqual(declined, [DEVICE_ID]);
    const expired = signedIn({ declineDevice: async () => fail(400, "expired") });
    assert.deepEqual(await declineActionResult(expired, DEVICE_ID), { state: { error: INSTALLER_AUTHORIZATION_EXPIRED_MESSAGE } });
});

test("sponsor portal: seats render, an unfunded account is asked to link a provider, other failures are errors", async () => {
    assert.deepEqual(await loadV2PortalView(stubClient({ sponsorPortal: async () => ({ ok: true, value: PORTAL }) })), { kind: "seats", data: PORTAL });
    assert.deepEqual(await loadV2PortalView(stubClient({ sponsorPortal: async () => fail(403, "funding_required") })), { kind: "funding-required" });
    assert.deepEqual(await loadV2PortalView(stubClient({ sponsorPortal: async () => fail(502, "invalid_response") })), {
        kind: "error", message: GENERIC_ERROR_MESSAGE,
    });
});

test("sponsor actions: a code is shown once, funding_required explains linking, removal reloads the portal", async () => {
    const created = signedIn({ createSponsorCode: async () => ({ ok: true, value: "AB2C-DEF3-GH45" }) });
    assert.deepEqual(await createV2CodeActionResult(created), { state: { code: "AB2C-DEF3-GH45", error: null } });
    const unfunded = signedIn({ createSponsorCode: async () => fail(403, "funding_required") });
    assert.deepEqual(await createV2CodeActionResult(unfunded), { state: { code: null, error: FUNDING_REQUIRED_MESSAGE } });
    const removed: string[] = [];
    const remover = signedIn({ removeSeat: async (account) => { removed.push(account); return { ok: true, value: null }; } });
    assert.deepEqual(await removeV2SeatActionResult(remover, ACCOUNT_ID), redirectTo("/nightly/v2/sponsor"));
    assert.deepEqual(removed, [ACCOUNT_ID]);
    assert.deepEqual(await createV2CodeActionResult({ sameOrigin: true, client: null }),
        redirectTo(`/login?${new URLSearchParams({ next: "/nightly/v2/sponsor" })}`));
});
