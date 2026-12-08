"use client";

import { useId, useState } from "react";
import { isValidVpsName } from "@/app/lib/vps-manager/orders";
import type { OrderRequest, OrderResult, Plan, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ActionForm, actionButtonClass, OutcomeNotice } from "./ActionForm";
import { ReadCard } from "./ReadCard";
import { inventoryRead, ordersRead, plansRead } from "./read-definitions";
import { Amount, cycleLabel, enumLabel, fieldClass } from "./presentation";
import { useVpsAction } from "./use-action";
import { useReads, useRefreshReads, useVpsPorts } from "./use-reads";

// The picker's value before a plan is picked; offers are keyed by plan and region, never by list position.
const NO_OFFER = "";

/** What the admin picked: an offer's plan and region, an image and the VPS name. */
type Choice = { planId: string; regionId: string; imageId: string; name: string };

/** The picker key of one offer. */
function offerKey(plan: Pick<Plan, "planId" | "regionId">): string {
    return `${plan.planId}:${plan.regionId}`;
}

/** One provider's order form: pick an allowlisted plan, region and image (ORD1), review the first-term price (ORD6),
 * then place the order with one key per intent (ORD2, ORD3). */
export function NewOrderCard({ provider }: { provider: ProviderStatus }) {
    const { writes } = useVpsPorts();
    const { data: [list], sources, refresh } = useReads([plansRead(provider)]);
    const refreshOrders = useRefreshReads([ordersRead(provider)]);
    const refreshInventory = useRefreshReads([inventoryRead(provider)]);
    // An order changes both the orders list and, once provisioned, the inventory (UI6).
    const refreshAffected = async () => (await Promise.all([refreshOrders(), refreshInventory()])).every(Boolean);
    const order = useVpsAction((intent: OrderRequest, key) => writes.createOrder(provider.id, intent, key), refreshAffected);
    const [choice, setChoice] = useState<Choice>({ planId: "", regionId: "", imageId: "", name: "" });
    const [reviewing, setReviewing] = useState(false);
    const plans = list?.items ?? [];
    const plan = plans.find((offer) => offerKey(offer) === offerKey(choice));

    /** Places the reviewed order; after it applied the form resets, so the next order is a new intent. */
    async function place(reason: string) {
        if (plan === undefined) return;
        const outcome = await order.run({ planId: plan.planId, regionId: plan.regionId, imageId: choice.imageId, name: choice.name, reason });
        if (outcome.kind === "refused") return;
        setReviewing(false);
        if (outcome.kind === "applied") setChoice({ planId: "", regionId: "", imageId: "", name: "" });
    }

    return (
        <ReadCard title={`${provider.displayName} new order`} sources={sources} onRefresh={refresh}>
            {plans.length === 0 && <p className="text-sm text-foreground-muted">The vendor offers none of the allowlisted plans.</p>}
            {plans.length > 0 && !reviewing && (
                <OrderChoice plans={plans} plan={plan} choice={choice} onChange={setChoice} pending={order.pending} onReview={() => setReviewing(true)} />
            )}
            {reviewing && (
                <ActionForm label={`Confirm order ${choice.name}`} submitLabel="Place order" pending={order.pending} blocked={plan ? null : "The picked plan is no longer offered; go back and pick another."}
                    onSubmit={(reason) => void place(reason)} onCancel={() => setReviewing(false)}>
                    {plan && <OrderSummary plan={plan} choice={choice} />}
                </ActionForm>
            )}
            {order.pending && <p role="status" className="mt-2 text-xs text-foreground-muted">Ordering and re-reading the orders…</p>}
            <div className="mt-2">
                <OutcomeNotice last={order.last} applied={orderText}
                    check={(intent) => `look for an order or VPS named ${intent.name} before ordering again; a retry is refused with order_name_in_use once the vendor lists it.`} />
            </div>
        </ReadCard>
    );
}

/** The plan-and-region, image and name pickers (ORD1); out-of-stock offers cannot be picked. */
function OrderChoice({ plans, plan, choice, onChange, pending, onReview }: {
    plans: readonly Plan[];
    plan: Plan | undefined;
    choice: Choice;
    onChange: (choice: Choice) => void;
    pending: boolean;
    onReview: () => void;
}) {
    const id = useId();

    /** Picks an offer and resets the image to that offer's first allowlisted image. */
    function pick(key: string) {
        const offer = plans.find((candidate) => offerKey(candidate) === key);
        if (offer === undefined) return;
        onChange({ ...choice, planId: offer.planId, regionId: offer.regionId, imageId: offer.imageIds[0] ?? "" });
    }

    return (
        <div className="grid gap-3 text-xs md:grid-cols-3">
            <label htmlFor={`${id}-offer`} className="text-foreground-muted">Plan and region
                <select id={`${id}-offer`} className={fieldClass} value={plan ? offerKey(plan) : NO_OFFER} onChange={(event) => pick(event.target.value)}>
                    <option value={NO_OFFER} disabled>Pick a plan</option>
                    {plans.map((offer) => (
                        <option key={offerKey(offer)} value={offerKey(offer)} disabled={offer.stock === "out_of_stock"}>{offerLabel(offer)}</option>
                    ))}
                </select>
            </label>
            <label htmlFor={`${id}-image`} className="text-foreground-muted">Image
                <select id={`${id}-image`} className={fieldClass} value={choice.imageId} disabled={!plan} onChange={(event) => onChange({ ...choice, imageId: event.target.value })}>
                    {plan?.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                </select>
            </label>
            <label htmlFor={`${id}-name`} className="text-foreground-muted">VPS name (lowercase hostname label)
                <input id={`${id}-name`} className={fieldClass} value={choice.name} autoComplete="off" onChange={(event) => onChange({ ...choice, name: event.target.value })} />
            </label>
            <div><button type="button" className={actionButtonClass} disabled={pending || !plan || !isValidVpsName(choice.name)} onClick={onReview}>Review order</button></div>
        </div>
    );
}

/** What the admin confirms (ORD6): plan, region, image, name, first-term price and billing cycle. */
function OrderSummary({ plan, choice }: { plan: Plan; choice: Choice }) {
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-foreground-muted">Plan</dt><dd>{plan.name} ({plan.planId}), {specs(plan)}</dd>
            <dt className="text-foreground-muted">Region</dt><dd>{plan.regionId}</dd>
            <dt className="text-foreground-muted">Image</dt><dd>{choice.imageId}</dd>
            <dt className="text-foreground-muted">Name</dt><dd className="font-mono">{choice.name}</dd>
            <dt className="text-foreground-muted">First term</dt>
            <dd>{plan.price === null ? "Price unknown" : <Amount microcents={plan.price.amountMicrocents} manual={plan.source === "manual"} />} per {cycleLabel(plan.cycle)}</dd>
            <dt className="text-foreground-muted">Stock</dt><dd>{enumLabel(plan.stock)}</dd>
        </dl>
    );
}

/** One picker option: plan, region, specs and stock. */
function offerLabel(plan: Plan): string {
    return `${plan.name} — ${plan.regionId} — ${specs(plan)} — ${enumLabel(plan.stock)}`;
}

/** A plan's vCPU, RAM and disk. */
function specs(plan: Plan): string {
    return `${plan.vCpu} vCPU · ${Math.round(plan.ramMiB / 1024)} GiB RAM · ${plan.diskGiB} GiB disk`;
}

/** Describes an accepted order, flagging a fleet SSH key the vendor could not apply (ORD2). */
function orderText({ order }: OrderResult): string {
    const key = order.sshKeyApplied ? "" : " The vendor could not apply the fleet SSH key; reinstall the VPS from the Inventory tab once it is ready.";
    return `Order ${order.orderRef} accepted (${enumLabel(order.status)}).${key}`;
}
