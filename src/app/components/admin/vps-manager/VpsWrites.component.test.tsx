import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { VpsManagerError } from "@/app/lib/vps-manager/http-client";
import { USD } from "@/app/lib/vps-manager/test-fixtures";
import type { Invoice, Order, Plan, VpsActionResult } from "@/app/lib/vps-manager/types";
import {
    AS_OF, button, click, controlPlaneWith, enter, fakeManager, fakeWrites, inventory, provider, runningVps, settle, mountDashboardRoot,
} from "./test-harness";

const dashboard = mountDashboardRoot();
const LIFECYCLE = provider("alpha", "Alpha", ["term_control", "reboot", "rescue", "reinstall"], ["debian-12"]);
const ACCEPTED: VpsActionResult = { actionType: "vps.reboot", auditEventId: null, acceptedAt: AS_OF, providerId: "alpha", vpsId: "alpha-1" };

afterEach(() => vi.useRealTimers());

/** The manager with Alpha listing running alpha-1 and alpha-2. */
function lifecycleManager() {
    const manager = fakeManager([LIFECYCLE]);
    manager.listVps.mockImplementation(async () => inventory("alpha", [runningVps("alpha", "alpha-1"), runningVps("alpha", "alpha-2")]));
    return manager;
}

/** The inventory row for a VPS id plus the action panel row right below it. */
function rowOf(vpsId: string): HTMLElement {
    const cell = [...dashboard.container.querySelectorAll("td")].find((candidate) => candidate.textContent?.endsWith(vpsId) && candidate.querySelector(".font-mono"));
    const row = cell?.closest("tr");
    if (!row) throw new Error(`No row for ${vpsId}`);
    return row;
}

it.each([
    { cp: "registers alpha-1", controlPlane: controlPlaneWith([{ providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 0 }]), refused: ["alpha-1"], reason: "registered" },
    { cp: "host list cannot be read", controlPlane: { listHosts: async () => { throw new Error("CP down"); } }, refused: ["alpha-1", "alpha-2"], reason: "has not loaded" },
])("TRM2: cancel and reinstall are refused when the CP $cp", async ({ controlPlane, refused, reason }) => {
    await dashboard.render({ manager: lifecycleManager(), controlPlane }, "inventory");

    for (const vpsId of ["alpha-1", "alpha-2"]) {
        for (const action of ["Cancel at term end", "Reinstall"]) {
            await click(rowOf(vpsId), action);
            const form = dashboard.region(`${action} ${vpsId}`);
            await enter(form, "Type", vpsId);
            const isRefused = refused.includes(vpsId);
            expect(form.textContent?.includes(reason)).toBe(isRefused);
            expect(button(form, action).disabled).toBe(isRefused);
            await click(form, "Back");
        }
    }
});

it("TRM3, API8: cancel is sent only once the VPS name is typed, with the reason and an Idempotency-Key", async () => {
    const writes = fakeWrites();
    writes.cancelAtTermEnd.mockResolvedValue({ ...ACCEPTED, actionType: "vps.cancel_at_term_end", vpsId: "alpha-2", changed: true, termEndsAt: "2027-01-01T00:00:00.000Z" });
    await dashboard.render({ manager: lifecycleManager(), writes }, "inventory");

    await click(rowOf("alpha-2"), "Cancel at term end");
    const form = dashboard.region("Cancel at term end alpha-2");
    await enter(form, "Type", "alpha-1");
    expect(button(form, "Cancel at term end").disabled).toBe(true);
    await enter(form, "Type", "alpha-2");
    await enter(form, "Reason", "Retiring the region");
    await click(form, "Cancel at term end");

    expect(writes.cancelAtTermEnd).toHaveBeenCalledExactlyOnceWith({ providerId: "alpha", vpsId: "alpha-2", reason: "Retiring the region" }, expect.stringMatching(/^[A-Za-z0-9_-]{16,128}$/u));
    expect(dashboard.region("Alpha inventory").textContent).toContain("Applied. Term ends");
});

it("UI6: after outcome_unknown the inventory is re-read with refresh=true before a new attempt, which uses a new key", async () => {
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes.reboot.mockRejectedValueOnce(new VpsManagerError("outcome_unknown", "Outcome unknown (outcome_unknown)")).mockResolvedValueOnce(ACCEPTED);
    await dashboard.render({ manager, writes }, "inventory");

    await click(rowOf("alpha-1"), "Reboot");
    await click(dashboard.region("Reboot alpha-1"), "Reboot");

    expect(manager.listVps).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    expect(dashboard.region("Alpha inventory").querySelector('[role="alert"]')?.textContent).toContain("The vendor may have applied it");
    await click(rowOf("alpha-1"), "Reboot");
    await click(dashboard.region("Reboot alpha-1"), "Reboot");
    const [[, firstKey], [, secondKey]] = writes.reboot.mock.calls;
    expect(secondKey).not.toBe(firstKey);
});

it("UI6, API4: a refused action keeps its form open, re-reads nothing, and its retry reuses the key", async () => {
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes.reboot.mockRejectedValue(new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)"));
    await dashboard.render({ manager, writes }, "inventory");
    const reads = manager.listVps.mock.calls.length;

    await click(rowOf("alpha-1"), "Reboot");
    await click(dashboard.region("Reboot alpha-1"), "Reboot");
    await click(dashboard.region("Reboot alpha-1"), "Reboot");

    expect(manager.listVps.mock.calls.length).toBe(reads);
    expect(dashboard.region("Alpha inventory").querySelector('[role="alert"]')?.textContent).toContain("vendor_unavailable");
    const [[, firstKey], [, secondKey]] = writes.reboot.mock.calls;
    expect(secondKey).toBe(firstKey);
});

it("TRM5: a reinstall of a running VPS is not sent when its current host keys cannot be read", async () => {
    const manager = lifecycleManager();
    manager.getVpsHostKeys.mockRejectedValue(new VpsManagerError("host_key_unavailable", "Host key unavailable (host_key_unavailable)"));
    const writes = fakeWrites();
    await dashboard.render({ manager, writes, controlPlane: controlPlaneWith() }, "inventory");

    await click(rowOf("alpha-2"), "Reinstall");
    const form = dashboard.region("Reinstall alpha-2");
    await enter(form, "Type", "alpha-2");
    await click(form, "Reinstall");

    expect(writes.reinstall).not.toHaveBeenCalled();
    expect(dashboard.region("Alpha inventory").textContent).toContain("The current host keys could not be read");
});

it("UI4: an accepted rescue re-reads the inventory with refresh=true every 30 s until the VPS is in rescue, then stops", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const manager = lifecycleManager();
    const writes = fakeWrites();
    writes.rescue.mockResolvedValue({ ...ACCEPTED, actionType: "vps.rescue" });
    await dashboard.render({ manager, writes }, "inventory");
    await click(rowOf("alpha-1"), "Rescue");
    await click(dashboard.region("Rescue alpha-1"), "Rescue");
    const reads = () => manager.listVps.mock.calls.length;
    const afterAction = reads();

    manager.listVps.mockImplementation(async () => inventory("alpha", [runningVps("alpha", "alpha-1", { status: "rescue" }), runningVps("alpha", "alpha-2")]));
    await act(async () => vi.advanceTimersByTime(30_000));
    await settle();
    expect([reads() - afterAction, manager.listVps.mock.lastCall?.[1]]).toEqual([1, true]);
    expect(dashboard.region("Alpha inventory").textContent).toContain("Finished: the VPS is rescue");

    await act(async () => vi.advanceTimersByTime(90_000));
    await settle();
    expect(reads() - afterAction).toBe(1);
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

it("ORD6, ORD2: the review shows plan, region, first-term price and cycle, and Place order sends the picked plan, image and name with a key", async () => {
    const writes = fakeWrites();
    writes.createOrder.mockResolvedValue({ ...ACCEPTED, actionType: "vps.order", order: ORDER });
    await dashboard.render({ manager: orderingManager(), writes }, "orders");
    const card = dashboard.region("Alpha new order");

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
});

it("UI4: the orders card re-reads with refresh=true every 30 s while an order is unsettled, and gives up after 30 minutes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const manager = orderingManager([ORDER]);
    await dashboard.render({ manager }, "orders");

    await act(async () => vi.advanceTimersByTime(30_000));
    await settle();
    expect(manager.listOrders).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));

    await act(async () => vi.advanceTimersByTime(30 * 60_000));
    await settle();
    const calls = manager.listOrders.mock.calls.length;
    expect(dashboard.region("Alpha orders").textContent).toContain("Stopped re-reading after 30 minutes");
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(manager.listOrders.mock.calls.length).toBe(calls);
});

it("ORD5: a ready order shows its VPS id, IPv4 and the scanned host key marked unverified", async () => {
    const manager = orderingManager([{ ...ORDER, status: "ready", vpsId: "vps-9" }]);
    manager.listVps.mockResolvedValue(inventory("alpha", [runningVps("alpha", "vps-9", { ipv4: "192.0.2.9" })]));
    manager.getVpsHostKeys.mockResolvedValue({
        providerId: "alpha", vpsId: "vps-9", ipv4: "192.0.2.9", asOf: AS_OF, trust: "first_use",
        keys: [{ publicKey: "ssh-ed25519 AAAAexample", sha256: `SHA256:${"c".repeat(43)}` }],
    });
    await dashboard.render({ manager }, "orders");
    const card = dashboard.region("Alpha orders");
    expect(manager.getVpsHostKeys).not.toHaveBeenCalled();

    await click(card, "Scan host key");

    expect(card.textContent).toContain("vps-9");
    expect(card.textContent).toContain("192.0.2.9");
    expect(card.textContent).toContain("Unverified (trust on first use)");
    expect(card.textContent).toContain(`SHA256:${"c".repeat(43)}`);
});

it("BIL3: Pay sends the amount due only once it is typed, and says the payment came from account credit", async () => {
    const invoice: Invoice = {
        providerId: "alpha", id: "inv-1", number: "2026-0042", issuedOn: "2026-12-01", dueOn: "2026-12-15",
        amount: { amountMicrocents: 1_234 * USD / 100, currency: "USD" }, amountDue: { amountMicrocents: 1_234 * USD / 100, currency: "USD" }, status: "unpaid", vpsIds: [],
    };
    const manager = fakeManager([provider("alpha", "Alpha", ["invoices", "pay"])]);
    manager.listInvoices.mockImplementation(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, items: [invoice] }));
    const writes = fakeWrites();
    writes.payInvoice.mockResolvedValue({ ...ACCEPTED, actionType: "invoice.pay", invoiceId: "inv-1", changed: true, invoiceStatus: "paid", paidFrom: "credit" });
    await dashboard.render({ manager, writes }, "costs");
    const card = [...dashboard.container.querySelectorAll<HTMLElement>("section")].find((section) => section.getAttribute("aria-label")?.startsWith("Alpha invoices"));
    if (!card) throw new Error("No invoices card");

    await click(card, "Pay");
    const form = dashboard.region("Pay invoice 2026-0042");
    await enter(form, "Type", "$12.00");
    expect(button(form, "Pay").disabled).toBe(true);
    await enter(form, "Type", "$12.34");
    await click(form, "Pay");

    expect(writes.payInvoice).toHaveBeenCalledExactlyOnceWith({ providerId: "alpha", invoiceId: "inv-1", expectedAmountMicrocents: 1_234 * USD / 100, reason: "" }, expect.any(String));
    expect(card.textContent).toContain("Paid from account credit.");
});
