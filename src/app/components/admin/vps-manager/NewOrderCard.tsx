"use client";

import { useId, useState } from "react";
import type { OrderRequest, OrderResult, Plan, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ActionForm, actionButtonClass, OutcomeNotice } from "./ActionForm";
import { ReadCard } from "./ReadCard";
import { inventoryRead, ordersRead, plansRead } from "./read-definitions";
import { Amount, cycleLabel } from "./presentation";
import { useVpsAction } from "./use-action";
import { useReads, useRefreshReads, useVpsReadDependencies } from "./use-reads";

// The vendor VPS name: a hostname label, as the manager validates it (ORD2).
const NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/u;
const inputClass = "mt-1 min-h-9 w-full border border-white/15 bg-background px-2 text-xs text-foreground outline-none focus:border-gold";

type Choice = { offer: number; imageId: string; name: string };

/** One provider's order form: pick an allowlisted plan, region and image (ORD1), review the first-term price (ORD6),
 * then place the order with one key per intent (ORD2, ORD3). */
export function NewOrderCard({ provider }: { provider: ProviderStatus }) {
    const { writes } = useVpsReadDependencies();
    const { data: [list], sources, refresh } = useReads([plansRead(provider)]);
    const refreshOrders = useRefreshReads([ordersRead(provider)]);
    const refreshInventory = useRefreshReads([inventoryRead(provider)]);
    const order = useVpsAction(
        (intent: OrderRequest, key) => writes.createOrder(provider.id, intent, key),
        async () => void await Promise.all([refreshOrders(), refreshInventory()]),
    );
    const [choice, setChoice] = useState<Choice | null>(null);
    const [reviewing, setReviewing] = useState(false);
    const plans = list?.items ?? [];
    const plan = choice === null ? undefined : plans[choice.offer];

    /** Places the reviewed order; a new choice is a new intent, so the form resets after it applied. */
    async function place(reason: string) {
        if (plan === undefined || choice === null) return;
        const outcome = await order.run({ planId: plan.planId, regionId: plan.regionId, imageId: choice.imageId, name: choice.name, reason });
        if (outcome.kind === "refused") return;
        setReviewing(false);
        if (outcome.kind === "applied") setChoice(null);
    }

    return (
        <ReadCard title={`${provider.displayName} new order`} sources={sources} onRefresh={refresh}>
            {plans.length === 0 && <p className="text-sm text-foreground-muted">The vendor offers none of the allowlisted plans.</p>}
            {plans.length > 0 && !reviewing && (
                <OrderChoice plans={plans} choice={choice} onChange={setChoice} pending={order.pending} onReview={() => setReviewing(true)} />
            )}
            {reviewing && plan && choice && (
                <ActionForm label={`Confirm order ${choice.name}`} submitLabel="Place order" pending={order.pending} onSubmit={(reason) => void place(reason)} onCancel={() => setReviewing(false)}>
                    <OrderSummary plan={plan} choice={choice} />
                </ActionForm>
            )}
            {order.pending && <p role="status" className="mt-2 text-xs text-foreground-muted">Ordering and re-reading the orders…</p>}
            <div className="mt-2">
                <OutcomeNotice outcome={order.outcome} applied={orderText}
                    check={`look for an order or VPS named ${choice?.name ?? "as requested"} before ordering again; a retry is refused with order_name_in_use once the vendor lists it.`} />
            </div>
        </ReadCard>
    );
}

/** The plan-and-region, image and name pickers (ORD1); out-of-stock offers cannot be picked. */
function OrderChoice({ plans, choice, onChange, pending, onReview }: {
    plans: readonly Plan[];
    choice: Choice | null;
    onChange: (choice: Choice) => void;
    pending: boolean;
    onReview: () => void;
}) {
    const id = useId();
    const current = choice ?? { offer: -1, imageId: "", name: "" };
    const plan = plans[current.offer];
    const nameValid = NAME_PATTERN.test(current.name);
    const pick = (offer: number) => onChange({ ...current, offer, imageId: plans[offer]?.imageIds[0] ?? "" });

    return (
        <div className="grid gap-3 text-xs md:grid-cols-3">
            <label htmlFor={`${id}-offer`} className="text-foreground-muted">Plan and region
                <select id={`${id}-offer`} className={inputClass} value={current.offer} onChange={(event) => pick(Number(event.target.value))}>
                    <option value={-1} disabled>Pick a plan</option>
                    {plans.map((offer, index) => (
                        <option key={`${offer.planId}:${offer.regionId}`} value={index} disabled={offer.stock === "out_of_stock"}>{offerLabel(offer)}</option>
                    ))}
                </select>
            </label>
            <label htmlFor={`${id}-image`} className="text-foreground-muted">Image
                <select id={`${id}-image`} className={inputClass} value={current.imageId} disabled={!plan} onChange={(event) => onChange({ ...current, imageId: event.target.value })}>
                    {plan?.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                </select>
            </label>
            <label htmlFor={`${id}-name`} className="text-foreground-muted">VPS name (lowercase hostname label)
                <input id={`${id}-name`} className={inputClass} value={current.name} autoComplete="off" onChange={(event) => onChange({ ...current, name: event.target.value })} />
            </label>
            <div><button type="button" className={actionButtonClass} disabled={pending || !plan || !nameValid} onClick={onReview}>Review order</button></div>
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
            <dt className="text-foreground-muted">Stock</dt><dd>{plan.stock.replaceAll("_", " ")}</dd>
        </dl>
    );
}

/** One picker option: plan, region, specs and stock. */
function offerLabel(plan: Plan): string {
    return `${plan.name} — ${plan.regionId} — ${specs(plan)} — ${plan.stock.replaceAll("_", " ")}`;
}

/** A plan's vCPU, RAM and disk. */
function specs(plan: Plan): string {
    return `${plan.vCpu} vCPU · ${Math.round(plan.ramMiB / 1024)} GiB RAM · ${plan.diskGiB} GiB disk`;
}

/** Describes an accepted order, flagging a fleet SSH key the vendor could not apply (ORD2). */
function orderText({ order }: OrderResult): string {
    const key = order.sshKeyApplied ? "" : " The vendor could not apply the fleet SSH key; reinstall the VPS from the Inventory tab once it is ready.";
    return `Order ${order.orderRef} accepted (${order.status.replaceAll("_", " ")}).${key}`;
}
