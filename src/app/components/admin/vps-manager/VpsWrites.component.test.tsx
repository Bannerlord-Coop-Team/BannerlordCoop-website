import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { formatLocalDateTime } from "@/app/components/admin/LocalDateTime";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import { USD } from "@/app/lib/vps-manager/test-fixtures";
import type { HostKeys, Invoice, Order, Plan, Vps, VpsActionResult } from "@/app/lib/vps-manager/types";
import {
    AS_OF, button, click, controlPlaneWith, enter, fakeManager, fakeWrites, inventory, provider, runningVps, settle, mountDashboardRoot, type FakeManager,
} from "./test-harness";

const dashboard = mountDashboardRoot();
const LIFECYCLE = provider("alpha", "Alpha", ["term_control", "reboot", "rescue", "reinstall"], ["debian-12"]);
const ACCEPTED: VpsActionResult = { actionType: "vps.reboot", auditEventId: null, acceptedAt: AS_OF, providerId: "alpha", vpsId: "alpha-1" };
const TERM_END = "2027-01-01T00:00:00.000Z";

afterEach(() => vi.useRealTimers());

/** The manager with Alpha listing running alpha-1 and alpha-2. */
function lifecycleManager() {
    const manager = fakeManager([LIFECYCLE]);
    manager.listVps.mockImplementation(async () => inventory("alpha", [runningVps("alpha", "alpha-1"), runningVps("alpha", "alpha-2")]));
    return manager;
}

/** A first-use host-key read of alpha-2 with one key. */
function hostKeys(sha256: string): HostKeys {
    return { providerId: "alpha", vpsId: "alpha-2", ipv4: "192.0.2.2", asOf: AS_OF, trust: "first_use", keys: [{ publicKey: "ssh-ed25519 AAAA", sha256 }] };
}

/** Advances the fake clock past one 30 s live re-read and lets its reads settle. */
async function nextLivePoll(milliseconds = 30_000) {
    await act(() => vi.advanceTimersByTimeAsync(milliseconds));
    await settle();
}

/** The exact texts of a card's status notices. */
function statusTexts(card: HTMLElement): (string | null)[] {
    return [...card.querySelectorAll('[role="status"]')].map((element) => element.textContent);
}

/** The inventory row whose id cell names the VPS, without the action panel row below it. */
function rowOf(vpsId: string): HTMLElement {
    const cell = [...dashboard.container.querySelectorAll("td")].find((candidate) => candidate.textContent?.endsWith(vpsId) && candidate.querySelector(".font-mono"));
    const row = cell?.closest("tr");
    if (!row) throw new Error(`No row for ${vpsId}`);
    return row;
}

it.each([
    {
        cp: "registers alpha-1", controlPlane: controlPlaneWith([{ providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 0 }]), reason: "registered",
        cases: [["alpha-1", "Cancel at term end", true], ["alpha-1", "Reinstall", true], ["alpha-2", "Cancel at term end", false], ["alpha-2", "Reinstall", false]],
    },
    {
        cp: "host list cannot be read", controlPlane: { listHosts: async () => { throw new Error("CP down"); } }, reason: "has not loaded",
        cases: [["alpha-1", "Cancel at term end", true], ["alpha-1", "Reinstall", true], ["alpha-2", "Cancel at term end", true], ["alpha-2", "Reinstall", true]],
    },
] as const)("TRM2: cancel and reinstall are refused when the CP $cp; reboot never is", async ({ controlPlane, reason, cases }) => {
    await dashboard.render({ reads: lifecycleManager(), controlPlane }, "inventory");

    for (const [vpsId, action, refused] of cases) {
        await click(rowOf(vpsId), action);
        const form = dashboard.region(`${action} ${vpsId}`);
        await enter(form, "Type", vpsId);
        expect(form.textContent?.includes(reason), `${action} ${vpsId} says why it is refused`).toBe(refused);
        expect(button(form, action).disabled, `${action} ${vpsId} cannot be sent`).toBe(refused);
        await click(form, "Back");
    }
    await click(rowOf("alpha-1"), "Reboot");
    expect(button(dashboard.region("Reboot alpha-1"), "Reboot").disabled).toBe(false);
});

it("TRM3, API8: cancel is sent only once the VPS name is typed, with the reason and an Idempotency-Key", async () => {
    const writes = fakeWrites();
    writes.cancelAtTermEnd.mockResolvedValue({ ...ACCEPTED, actionType: "vps.cancel_at_term_end", vpsId: "alpha-2", changed: true, termEndsAt: TERM_END });
    await dashboard.render({ reads: lifecycleManager(), writes }, "inventory");

    await click(rowOf("alpha-2"), "Cancel at term end");
    const form = dashboard.region("Cancel at term end alpha-2");
    await enter(form, "Type", "alpha-1");
    expect(button(form, "Cancel at term end").disabled).toBe(true);
    await enter(form, "Type", "alpha-2");
    await enter(form, "Reason", "Retiring the region");
    await click(form, "Cancel at term end");

    expect(writes.cancelAtTermEnd).toHaveBeenCalledExactlyOnceWith({ providerId: "alpha", vpsId: "alpha-2", reason: "Retiring the region" }, expect.stringMatching(/^[A-Za-z0-9_-]{16,128}$/u));
});

it.each([
    { changed: true, termEndsAt: TERM_END, notice: `Applied. Term ends: ${formatLocalDateTime(TERM_END)}.` },
    { changed: false, termEndsAt: TERM_END, notice: `Already in place; nothing changed. Term ends: ${formatLocalDateTime(TERM_END)}.` },
    { changed: null, termEndsAt: null, notice: "The vendor cannot tell whether anything changed. Term ends: unknown." },
])("TRM1: a cancel's result says whether it changed anything and when the term ends, each unknown when the vendor cannot tell (changed: $changed)", async ({ changed, termEndsAt, notice }) => {
    const writes = fakeWrites();
    writes.cancelAtTermEnd.mockResolvedValue({ ...ACCEPTED, actionType: "vps.cancel_at_term_end", changed, termEndsAt });
    await dashboard.render({ reads: lifecycleManager(), writes }, "inventory");

    await click(rowOf("alpha-1"), "Cancel at term end");
    const form = dashboard.region("Cancel at term end alpha-1");
    await enter(form, "Type", "alpha-1");
    await click(form, "Cancel at term end");

    expect(statusTexts(dashboard.region("Alpha inventory"))).toContain(notice);
});

const REREAD_ALPHA_1 = async () => inventory("alpha", [runningVps("alpha", "alpha-1")]);

it.each([
    { action: "Reboot", write: "reboot", listVps: REREAD_ALPHA_1, reread: "The vendor state shown was re-read just now.", check: "A reboot", followed: false },
    { action: "Reboot", write: "reboot", listVps: async () => { throw new VpsManagerError("vendor_unavailable", "Vendor unavailable"); }, reread: "Re-reading the vendor state failed; use Refresh before checking it.", check: "A reboot", followed: false },
    { action: "Rescue", write: "rescue", listVps: REREAD_ALPHA_1, reread: "The vendor state shown was re-read just now.", check: "The status reaches rescue", followed: true },
] as const)("UI6, UI4: after outcome_unknown on a $write the inventory is re-read with refresh=true and says whether that re-read worked ($reread) and what to check, a rescue is followed, and a new attempt uses a new key", async ({ action, write, listVps, reread, check, followed }) => {
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes[write].mockRejectedValueOnce(new VpsManagerError("outcome_unknown", "Outcome unknown (outcome_unknown)")).mockResolvedValueOnce(ACCEPTED);
    await dashboard.render({ reads: manager, writes }, "inventory");
    manager.listVps.mockImplementation(listVps);

    await click(rowOf("alpha-1"), action);
    await click(dashboard.region(`${action} alpha-1`), action);

    expect(manager.listVps).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    const card = dashboard.region("Alpha inventory");
    expect(card.textContent).toContain(`The vendor may have applied it (Outcome unknown (outcome_unknown)). ${reread} ${check}`);
    expect(card.textContent?.includes("In progress: the VPS is running"), "followed until it settles").toBe(followed);
    await click(dashboard.region(`${action} alpha-1`), action);
    const [[, firstKey], [, secondKey]] = writes[write].mock.calls;
    expect(secondKey).not.toBe(firstKey);
});

it("UI6, API4, UI4: a refused action is disabled while in flight, keeps its form open, re-reads the inventory with refresh=true, is not followed, and its retry reuses the key", async () => {
    const manager = lifecycleManager();
    const writes = fakeWrites();
    const refusal = new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
    let refuse: () => void = () => undefined;
    writes.rescue.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => reject(refusal); })).mockRejectedValue(refusal);
    await dashboard.render({ reads: manager, writes }, "inventory");
    const card = dashboard.region("Alpha inventory");

    await click(rowOf("alpha-1"), "Rescue");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");
    expect(card.textContent).toContain("Sending and re-reading the vendor state");
    expect(button(rowOf("alpha-1"), "Rescue").disabled).toBe(true);
    await act(async () => refuse());
    await settle();
    expect(manager.listVps).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    expect(card.textContent, "a refused rescue is not followed").not.toContain("In progress");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");

    expect(card.querySelector('[role="alert"]')?.textContent).toContain("vendor_unavailable");
    const [[, firstKey], [, secondKey]] = writes.rescue.mock.calls;
    expect(secondKey).toBe(firstKey);
});

it("TRM5: a reinstall of a running VPS whose host keys cannot be read first is sent anyway, noted, and clears the row's earlier follow", async () => {
    const manager = lifecycleManager();
    manager.getVpsHostKeys.mockRejectedValue(new VpsManagerError("host_key_unavailable", "Host key unavailable (host_key_unavailable)"));
    const writes = fakeWrites();
    writes.rescue.mockResolvedValue({ ...ACCEPTED, actionType: "vps.rescue", vpsId: "alpha-2" });
    writes.reinstall.mockResolvedValue({ ...ACCEPTED, actionType: "vps.reinstall", vpsId: "alpha-2" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    const card = dashboard.region("Alpha inventory");
    await click(rowOf("alpha-2"), "Rescue");
    await click(dashboard.region("Rescue alpha-2"), "Rescue");
    expect(card.textContent).toContain("In progress: the VPS is running");

    await click(rowOf("alpha-2"), "Reinstall");
    await enter(dashboard.region("Reinstall alpha-2"), "Type", "alpha-2");
    await click(dashboard.region("Reinstall alpha-2"), "Reinstall");

    expect(writes.reinstall).toHaveBeenCalledOnce();
    const note = [...card.querySelectorAll('[role="status"]')].find((element) => element.textContent?.startsWith("The host keys could not be read beforehand"));
    expect(note?.textContent, "a status, not an alert").toContain("(Host key unavailable (host_key_unavailable)), so this reinstall is not followed");
    expect(card.textContent, "no follow on the row").not.toContain("In progress");
});

it("TRM5, UI6: while the reinstall's host keys are read, the row's buttons and the form's submit and Back are disabled", async () => {
    const manager = lifecycleManager();
    const baseline = Promise.withResolvers<HostKeys>();
    manager.getVpsHostKeys.mockReturnValue(baseline.promise);
    const writes = fakeWrites();
    writes.reinstall.mockResolvedValue({ ...ACCEPTED, actionType: "vps.reinstall", vpsId: "alpha-2" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    await click(rowOf("alpha-2"), "Reinstall");
    const form = dashboard.region("Reinstall alpha-2");
    await enter(form, "Type", "alpha-2");
    await click(form, "Reinstall");

    const controls = [button(rowOf("alpha-2"), "Reboot"), button(form, "Reinstall"), button(form, "Back")];
    expect(controls.map((control) => control.disabled)).toEqual([true, true, true]);
    expect(writes.reinstall, "not sent before the baseline is read").not.toHaveBeenCalled();
    await act(async () => baseline.resolve(hostKeys(`SHA256:${"a".repeat(43)}`)));
    await settle();
    expect(writes.reinstall).toHaveBeenCalledOnce();
});

it("UI4: an accepted rescue re-reads the inventory with refresh=true every 30 s until the VPS is in rescue, then stops", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes.rescue.mockResolvedValue({ ...ACCEPTED, actionType: "vps.rescue" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    await click(rowOf("alpha-1"), "Rescue");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");
    const reads = () => manager.listVps.mock.calls.length;
    const afterAction = reads();

    manager.listVps.mockImplementation(async () => inventory("alpha", [runningVps("alpha", "alpha-1", { status: "rescue" }), runningVps("alpha", "alpha-2")]));
    await nextLivePoll();
    expect(reads() - afterAction, "one re-read after 30 s").toBe(1);
    expect(manager.listVps.mock.lastCall?.[1], "the re-read uses refresh=true").toBe(true);
    expect(dashboard.region("Alpha inventory").textContent).toContain("Finished: the VPS is rescue");

    await nextLivePoll(90_000);
    expect(reads() - afterAction).toBe(1);
});

it("UI4: an action accepted after the card stopped re-reading starts a new 30-minute poll", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes.rescue.mockResolvedValue({ ...ACCEPTED, actionType: "vps.rescue" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    const card = dashboard.region("Alpha inventory");
    await click(rowOf("alpha-1"), "Rescue");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");
    await nextLivePoll(31 * 60_000);
    expect(card.textContent).toContain("Stopped re-reading after 30 minutes");

    await click(rowOf("alpha-1"), "Rescue");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");
    const afterAction = manager.listVps.mock.calls.length;
    await nextLivePoll();

    expect(manager.listVps.mock.calls.length - afterAction, "re-read again 30 s later").toBe(1);
    expect(card.textContent).not.toContain("Stopped re-reading");
});

it("UI4, TRM5: an accepted reinstall is followed until the host keys differ from those read before it, then shows the new keys", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const [oldKey, newKey] = [`SHA256:${"a".repeat(43)}`, `SHA256:${"b".repeat(43)}`];
    const manager = lifecycleManager();
    manager.getVpsHostKeys.mockResolvedValue(hostKeys(oldKey));
    const writes = fakeWrites();
    writes.reinstall.mockResolvedValue({ ...ACCEPTED, actionType: "vps.reinstall", vpsId: "alpha-2" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    const card = dashboard.region("Alpha inventory");

    await click(rowOf("alpha-2"), "Reinstall");
    await enter(dashboard.region("Reinstall alpha-2"), "Type", "alpha-2");
    await click(dashboard.region("Reinstall alpha-2"), "Reinstall");
    await nextLivePoll();
    expect(card.textContent).toContain("In progress: the VPS is running");
    manager.getVpsHostKeys.mockResolvedValue(hostKeys(newKey));
    await nextLivePoll();

    expect(writes.reinstall).toHaveBeenCalledExactlyOnceWith({ providerId: "alpha", vpsId: "alpha-2", imageId: "debian-12", reason: "" }, expect.any(String));
    expect(card.textContent).toContain(`Reinstalled. New host keys: Unverified (trust on first use)${newKey}`);
});

it("TRM5, UI4: a reinstall from rescue is not settled by host keys already read before it, only by new ones", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const [oldKey, newKey] = [`SHA256:${"a".repeat(43)}`, `SHA256:${"b".repeat(43)}`];
    let status: Vps["status"] = "running";
    const manager = lifecycleManager();
    manager.listVps.mockImplementation(async () => inventory("alpha", [runningVps("alpha", "alpha-1"), runningVps("alpha", "alpha-2", { status })]));
    manager.getVpsHostKeys.mockResolvedValue(hostKeys(oldKey));
    const writes = fakeWrites();
    writes.rescue.mockResolvedValue({ ...ACCEPTED, actionType: "vps.rescue", vpsId: "alpha-2" });
    writes.reinstall.mockResolvedValue({ ...ACCEPTED, actionType: "vps.reinstall", vpsId: "alpha-2" });
    await dashboard.render({ reads: manager, writes }, "inventory");
    const card = dashboard.region("Alpha inventory");
    // An earlier reinstall caches the old keys as its baseline.
    await click(rowOf("alpha-2"), "Reinstall");
    await enter(dashboard.region("Reinstall alpha-2"), "Type", "alpha-2");
    await click(dashboard.region("Reinstall alpha-2"), "Reinstall");
    status = "rescue";
    await click(rowOf("alpha-2"), "Rescue");
    await click(dashboard.region("Rescue alpha-2"), "Rescue");

    await click(rowOf("alpha-2"), "Reinstall");
    await enter(dashboard.region("Reinstall alpha-2"), "Type", "alpha-2");
    await click(dashboard.region("Reinstall alpha-2"), "Reinstall");
    status = "running";
    await nextLivePoll();
    expect(card.textContent, "the cached old keys do not settle it").toContain("In progress: the VPS is running");
    manager.getVpsHostKeys.mockResolvedValue(hostKeys(newKey));
    await nextLivePoll();

    expect(writes.reinstall).toHaveBeenCalledTimes(2);
    expect(card.textContent).toContain(`Reinstalled. New host keys: Unverified (trust on first use)${newKey}`);
});

const PLAN: Plan = {
    planId: "plan-s", regionId: "us-west", name: "Small", vCpu: 4, ramMiB: 8192, diskGiB: 80,
    price: { amountMicrocents: 12 * USD, currency: "USD" }, cycle: { unit: "month", count: 1 }, source: "vendor", stock: "in_stock", imageIds: ["debian-12", "debian-13"],
};
const ORDER: Order = {
    providerId: "alpha", orderRef: "order-1", name: "us-west-7", planId: "plan-s", regionId: "us-west", status: "provisioning",
    createdAt: AS_OF, vpsId: null, invoiceId: null, sshKeyApplied: true,
};

/** The manager with Alpha declaring `order` and offering one plan, listing the given orders. */
function orderingManager(orders: Order[] = []) {
    const manager = fakeManager([provider("alpha", "Alpha", ["order"], ["debian-12", "debian-13"])]);
    manager.listPlans.mockResolvedValue({ providerId: "alpha", asOf: AS_OF, items: [PLAN] });
    manager.listOrders.mockResolvedValue({ providerId: "alpha", asOf: AS_OF, items: orders });
    return manager;
}

it("ORD1, ORD6, ORD2, UI6: the picker and review show plan, region, first-term price and cycle, Place order sends the picked plan, image and name with a key, and the orders are re-read", async () => {
    const writes = fakeWrites();
    writes.createOrder.mockResolvedValue({ ...ACCEPTED, actionType: "vps.order", order: ORDER });
    const manager = orderingManager();
    await dashboard.render({ reads: manager, writes }, "orders");
    const card = dashboard.region("Alpha new order");
    expect(card.querySelector('option[value="plan-s:us-west"]')?.textContent).toContain("Small — us-west — 4 vCPU · 8 GiB RAM · 80 GiB disk — $12.00 per month");

    await enter(card, "Plan and region", "plan-s:us-west");
    await enter(card, "Image", "debian-13");
    await enter(card, "VPS name", "us-west-7");
    await click(card, "Review order");
    const review = dashboard.region("Confirm order us-west-7");
    expect(review.textContent).toContain("Small (plan-s)");
    expect(review.textContent).toContain("us-west");
    expect(review.textContent).toContain("$12.00 per month");
    await click(review, "Place order");

    expect(writes.createOrder).toHaveBeenCalledExactlyOnceWith("alpha", { planId: "plan-s", regionId: "us-west", imageId: "debian-13", name: "us-west-7", reason: "" }, expect.any(String));
    expect(card.textContent).toContain("Order order-1 accepted (provisioning)");
    expect(manager.listOrders).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
});

it("ORD2: Review stays disabled until the VPS name is a hostname label, and an order without the fleet SSH key says to reinstall", async () => {
    const writes = fakeWrites();
    writes.createOrder.mockResolvedValue({ ...ACCEPTED, actionType: "vps.order", order: { ...ORDER, sshKeyApplied: false } });
    await dashboard.render({ reads: orderingManager(), writes }, "orders");
    const card = dashboard.region("Alpha new order");

    await enter(card, "Plan and region", "plan-s:us-west");
    await enter(card, "VPS name", "US_West");
    expect(button(card, "Review order").disabled).toBe(true);
    await enter(card, "VPS name", "us-west-7");
    await click(card, "Review order");
    await click(dashboard.region("Confirm order us-west-7"), "Place order");

    expect(card.textContent).toContain("could not apply the fleet SSH key; reinstall the VPS");
});

it.each([
    { what: "reboot", view: "inventory", reads: lifecycleManager, write: "reboot", applied: ACCEPTED, form: "Reboot alpha-1", submit: "Reboot",
        open: () => click(rowOf("alpha-1"), "Reboot") },
    { what: "order", view: "orders", reads: orderingManager, write: "createOrder", applied: { ...ACCEPTED, actionType: "vps.order", order: ORDER }, form: "Confirm order us-west-7", submit: "Place order",
        open: async () => {
            const card = dashboard.region("Alpha new order");
            await enter(card, "Plan and region", "plan-s:us-west");
            await enter(card, "VPS name", "us-west-7");
            await click(card, "Review order");
        } },
] as const)("UI6, API4: after no response, retrying the same $what with its reason reuses the Idempotency-Key", async ({ view, reads, write, applied, form, submit, open }) => {
    const writes = fakeWrites();
    writes[write].mockRejectedValueOnce(new VpsManagerError("timeout", "The VPS Manager did not answer in time.")).mockResolvedValueOnce(applied);
    await dashboard.render({ reads: reads(), writes }, view);

    await open();
    await enter(dashboard.region(form), "Reason", "Stuck at boot");
    await click(dashboard.region(form), submit);
    await click(dashboard.region(form), submit);

    const [first, retry] = writes[write].mock.calls;
    expect(first).toContainEqual(expect.objectContaining({ reason: "Stuck at boot" }));
    expect(retry, "same intent and key").toEqual(first);
});

/** The manager with Alpha listing alpha-1 as reinstalling, as after a page reload mid-reinstall. */
function reinstallingManager() {
    const manager = lifecycleManager();
    manager.listVps.mockResolvedValue(inventory("alpha", [runningVps("alpha", "alpha-1", { status: "reinstalling" })]));
    return manager;
}

it.each([
    { what: "orders card while an order is unsettled", view: "orders", card: "Alpha orders", read: "listOrders", manager: () => orderingManager([ORDER]) },
    { what: "inventory card while a VPS is reinstalling", view: "inventory", card: "Alpha inventory", read: "listVps", manager: reinstallingManager },
] as const)("UI4: the $what re-reads with refresh=true every 30 s and gives up after 30 minutes", async ({ view, card, read, manager: build }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const manager: FakeManager = build();
    await dashboard.render({ reads: manager }, view);

    await nextLivePoll();
    expect(manager[read]).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));

    await nextLivePoll(30 * 60_000);
    const calls = manager[read].mock.calls.length;
    expect(dashboard.region(card).textContent).toContain("Stopped re-reading after 30 minutes");
    await nextLivePoll(60_000);
    expect(manager[read].mock.calls.length).toBe(calls);
});

it("UI4, ORD5: the orders card's poll that sees an order ready re-reads the inventory too, showing its VPS and IPv4, then stops re-reading", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const manager = orderingManager([ORDER]);
    await dashboard.render({ reads: manager }, "orders");

    manager.listOrders.mockResolvedValue({ providerId: "alpha", asOf: AS_OF, items: [{ ...ORDER, status: "ready", vpsId: "vps-9" }] });
    manager.listVps.mockResolvedValue(inventory("alpha", [runningVps("alpha", "vps-9", { ipv4: "192.0.2.9" })]));
    await nextLivePoll();
    expect(manager.listOrders).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    expect(manager.listVps).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    expect(dashboard.region("Alpha orders").textContent).toContain("vps-9192.0.2.9");
    const calls = [manager.listOrders.mock.calls.length, manager.listVps.mock.calls.length];
    await nextLivePoll(90_000);

    expect([manager.listOrders.mock.calls.length, manager.listVps.mock.calls.length]).toEqual(calls);
});

it.each([
    { outcome: "suggests a reinstall", cp: "has not registered its VPS", listHosts: async () => [], suggests: true, errors: [] },
    {
        outcome: "suggests no reinstall", cp: "has registered its VPS",
        listHosts: async () => [{ providerId: "alpha", vendorId: "vps-9", occupiedSlots: 0 }], suggests: false, errors: [],
    },
    {
        outcome: "suggests nothing and shows the error", cp: "host list cannot be read",
        listHosts: async () => { throw new Error("CP down"); }, suggests: false, errors: ["Control plane hosts: CP down"],
    },
])("ORD2: a ready order placed without the fleet SSH key $outcome when the CP $cp", async ({ listHosts, suggests, errors }) => {
    const reads = orderingManager([{ ...ORDER, status: "ready", vpsId: "vps-9", sshKeyApplied: false }]);
    await dashboard.render({ reads, controlPlane: { listHosts } }, "orders");

    const card = dashboard.region("Alpha orders");
    expect(card.textContent).toContain("vps-9");
    expect(card.textContent?.includes("Ordered without the fleet SSH key")).toBe(suggests);
    expect([...card.querySelectorAll('[role="alert"] > span')].map((alert) => alert.textContent?.trim())).toEqual(errors);
});

it.each([
    { what: "a ready order placed with the fleet SSH key", order: { status: "ready", vpsId: "vps-9", sshKeyApplied: true } },
    { what: "a provisioning order placed without it", order: { status: "provisioning", vpsId: null, sshKeyApplied: false } },
] as const)("ORD2: the CP host list is not read for $what", async ({ order }) => {
    const listHosts = vi.fn(async () => []);
    await dashboard.render({ reads: orderingManager([{ ...ORDER, ...order }]), controlPlane: { listHosts } }, "orders");

    expect(dashboard.region("Alpha orders").textContent).toContain("order-1");
    expect(listHosts).not.toHaveBeenCalled();
});

it("ORD2: only the ready order placed without the fleet SSH key suggests a reinstall when both VPSs are unregistered", async () => {
    const reads = orderingManager([
        { ...ORDER, orderRef: "order-8", status: "ready", vpsId: "vps-8", sshKeyApplied: true },
        { ...ORDER, orderRef: "order-9", status: "ready", vpsId: "vps-9", sshKeyApplied: false },
    ]);
    await dashboard.render({ reads, controlPlane: controlPlaneWith([]) }, "orders");

    const suggests = ["vps-8", "vps-9"].map((vpsId) => {
        const row = [...dashboard.region("Alpha orders").querySelectorAll("tr")].find((candidate) => candidate.textContent?.includes(vpsId));
        return row?.textContent?.includes("Ordered without the fleet SSH key");
    });
    expect(suggests).toEqual([false, true]);
});

it("ORD2, UI4: the live poll does not re-read a CP host list that failed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const manager = orderingManager([ORDER, { ...ORDER, orderRef: "order-9", status: "ready", vpsId: "vps-9", sshKeyApplied: false }]);
    const listHosts = vi.fn(async () => { throw new Error("CP down"); });
    await dashboard.render({ reads: manager, controlPlane: { listHosts } }, "orders");
    expect(dashboard.region("Alpha orders").textContent).toContain("CP down");
    const orderReads = manager.listOrders.mock.calls.length;
    const hostReads = listHosts.mock.calls.length;

    await nextLivePoll();

    expect(manager.listOrders.mock.calls.length).toBeGreaterThan(orderReads);
    expect(listHosts).toHaveBeenCalledTimes(hostReads);
});

it("ORD5: a ready order's IPv4 reads as loading while the inventory loads, and as unknown once that read failed", async () => {
    const manager = orderingManager([{ ...ORDER, status: "ready", vpsId: "vps-9" }]);
    let failInventory = (): void => undefined;
    manager.listVps.mockImplementation(() => new Promise((_, reject) => {
        failInventory = () => reject(new VpsManagerError("timeout", "The VPS Manager did not answer in time."));
    }));
    await dashboard.render({ reads: manager }, "orders");
    const card = dashboard.region("Alpha orders");
    expect(card.textContent).toContain("Loading IPv4…");

    failInventory();
    await settle();

    expect(card.textContent).toContain("IPv4 unknown (inventory not read)");
});

it("ORD5: a ready order shows its VPS id, IPv4 and the scanned host key marked unverified", async () => {
    const manager = orderingManager([{ ...ORDER, status: "ready", vpsId: "vps-9" }]);
    manager.listVps.mockResolvedValue(inventory("alpha", [runningVps("alpha", "vps-9", { ipv4: "192.0.2.9" })]));
    manager.getVpsHostKeys.mockResolvedValue({
        providerId: "alpha", vpsId: "vps-9", ipv4: "192.0.2.9", asOf: AS_OF, trust: "first_use",
        keys: [{ publicKey: "ssh-ed25519 AAAAexample", sha256: `SHA256:${"c".repeat(43)}` }],
    });
    await dashboard.render({ reads: manager }, "orders");
    const card = dashboard.region("Alpha orders");
    expect(manager.getVpsHostKeys).not.toHaveBeenCalled();

    await click(card, "Scan host key");

    expect(card.textContent).toContain("vps-9");
    expect(card.textContent).toContain("192.0.2.9");
    expect(card.textContent).toContain("Unverified (trust on first use)");
    expect(card.textContent).toContain(`SHA256:${"c".repeat(43)}`);
});

const UNPAID: Invoice = {
    providerId: "alpha", id: "inv-1", number: "2026-0042", issuedOn: "2026-12-01", dueOn: "2026-12-15",
    amount: { amountMicrocents: 1_234 * USD / 100, currency: "USD" }, amountDue: { amountMicrocents: 1_234 * USD / 100, currency: "USD" }, status: "unpaid", vpsIds: [],
};

/** Serves the unpaid invoice for any month range. */
function withUnpaidInvoice(manager: FakeManager) {
    manager.listInvoices.mockImplementation(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, items: [UNPAID] }));
}

/** The Costs tab's invoices card for Alpha. */
function alphaInvoices(): HTMLElement {
    return dashboard.regionStartingWith("Alpha invoices");
}

it.each([
    { changed: true, paidFrom: "credit", notice: "Paid from account credit." },
    { changed: true, paidFrom: "payment_method", notice: "Paid from the registered payment method." },
    { changed: false, paidFrom: null, notice: "Already paid; nothing was charged." },
] as const)("BIL3, UI6: Pay sends the amount due only once it is typed, says where the payment came from or that it was already paid ($notice), and re-reads the credit", async ({ changed, paidFrom, notice }) => {
    const manager = fakeManager([provider("alpha", "Alpha", ["invoices", "pay", "account_balance"])]);
    withUnpaidInvoice(manager);
    const writes = fakeWrites();
    writes.payInvoice.mockResolvedValue({ ...ACCEPTED, actionType: "invoice.pay", invoiceId: "inv-1", changed, invoiceStatus: "paid", paidFrom });
    await dashboard.render({ reads: manager, writes }, "costs");
    const card = alphaInvoices();

    await click(card, "Pay");
    const form = dashboard.region("Pay invoice 2026-0042");
    await enter(form, "Type", "$12.00");
    expect(button(form, "Pay").disabled).toBe(true);
    await enter(form, "Type", "$12.34");
    await click(form, "Pay");

    expect(writes.payInvoice).toHaveBeenCalledExactlyOnceWith({ providerId: "alpha", invoiceId: "inv-1", expectedAmountMicrocents: 1_234 * USD / 100, reason: "" }, expect.any(String));
    expect(statusTexts(card)).toContain(notice);
    expect(manager.getBalance).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
});

it("PRV3: under the read-only switch no write control shows, while the orders list and invoice PDFs stay", async () => {
    const everything = provider("alpha", "Alpha", ["order", "term_control", "reboot", "rescue", "reinstall", "invoices", "invoice_pdf", "pay"], ["debian-12"]);
    const manager = orderingManager([ORDER]);
    manager.listProviders.mockResolvedValue({ asOf: AS_OF, readOnly: true, items: [everything] });
    withUnpaidInvoice(manager);

    await dashboard.render({ reads: manager }, "inventory");
    expect(rowOf("alpha-1").querySelectorAll("button")).toHaveLength(0);
    await dashboard.render({ reads: manager }, "orders");
    expect(dashboard.mounted("Alpha new order"), "no new-order card").toBe(false);
    expect(dashboard.mounted("Alpha orders"), "the orders list stays").toBe(true);
    await dashboard.render({ reads: manager }, "costs");
    expect(alphaInvoices().querySelector("thead")?.textContent, "no Pay column").not.toContain("Pay");
    expect(alphaInvoices().querySelector('[aria-label="Download invoice 2026-0042 PDF"]'), "the invoice PDF stays").not.toBeNull();
});
