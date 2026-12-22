import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import { attemptWrite, type WriteOutcome } from "@/app/lib/vps-manager/manager-write";
import { VPS_NAME_PATTERN } from "@/app/lib/vps-manager/orders";
import type { OrderResult, VpsManagerReads, VpsManagerWrites } from "@/app/lib/vps-manager/types";
import type { AgentGate } from "./agent-access";
import { AgentActionError, runAuditedAction } from "./audited-action";

// The MCP tools an agent key reaches. Cancel, reinstall, reboot, rescue and payment have no tool, and the port below cannot send them.

/** The only VPS Manager calls agents may cause. */
export type AgentVpsManager = Pick<VpsManagerReads, "listProviders" | "listVps" | "listPlans" | "listOrders"> & Pick<VpsManagerWrites, "createOrder">;

// The manager's own id formats, checked here because they become URL path segments.
const providerId = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/u).describe("Provider id from list_vps_providers");
const vendorId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u);
const providerInput = z.strictObject({ providerId });
const orderInput = z.strictObject({
    providerId,
    planId: vendorId.describe("planId from list_vps_plans"),
    regionId: vendorId.describe("regionId of the same plan entry"),
    imageId: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/u).describe("One of the plan entry's imageIds"),
    name: z.string().regex(VPS_NAME_PATTERN).describe("New VPS name: a lowercase hostname label, unique at the vendor"),
    expectedPriceMicrocents: z.int().positive().describe("The plan entry's price.amountMicrocents (1 USD = 100,000,000); the order is refused if the price changed"),
    idempotencyKey: z.uuid().describe("A new UUID per intended order; reuse it only to retry that same order"),
    reason: z.string().trim().min(1).max(500).describe("Why this order is needed, for the audit log"),
});
type OrderInput = z.infer<typeof orderInput>;

type ToolDependencies = { gate: AgentGate; vps: AgentVpsManager; agentId: string };

/** Builds the MCP server one authenticated agent request talks to. */
export function createAgentMcpServer({ gate, vps, agentId }: ToolDependencies): McpServer {
    const server = new McpServer({ name: "bannerlordcoop-admin", version: "1.0.0" }, {
        instructions: "Scoped Bannerlord Coop admin tools. Every call is audited. Orders spend real money: read the plan price first and order once per intent.",
    });

    /** Runs one read under `vps.read` with its audit row. */
    const auditedRead = (name: string, request: Record<string, unknown>, read: () => Promise<unknown>) =>
        toolResult(() => runAuditedAction(gate, { agentId, name, scope: "vps.read", request }, () => attemptRead(read)));

    /** Registers one read of a single provider; each passes `false` for `refresh`, since the manager's cached answer is enough here. */
    const registerProviderRead = (name: string, description: string, read: (provider: string) => Promise<unknown>) => {
        server.registerTool(
            name,
            { description: `${description} Needs scope vps.read.`, inputSchema: providerInput, annotations: { readOnlyHint: true } },
            (input) => auditedRead(name, input, () => read(input.providerId)),
        );
    };

    server.registerTool(
        "list_vps_providers",
        { description: "Lists VPS providers with their status and capabilities. Needs scope vps.read.", inputSchema: z.strictObject({}), annotations: { readOnlyHint: true } },
        (input) => auditedRead("list_vps_providers", input, () => vps.listProviders(neverAborted())),
    );
    registerProviderRead(
        "list_vps",
        "Lists a provider's VPSs with their status and billing.",
        (provider) => vps.listVps(provider, false, neverAborted()),
    );
    registerProviderRead(
        "list_vps_plans",
        "Lists the plans that may be ordered, with first-term price, stock, regions and images.",
        (provider) => vps.listPlans(provider, false, neverAborted()),
    );
    registerProviderRead(
        "list_vps_orders",
        "Lists the orders the vendor still reports and their status.",
        (provider) => vps.listOrders(provider, false, neverAborted()),
    );
    server.registerTool("order_vps", {
        description: "Orders one VPS and spends real money, within the key's spend limit. The VPS renews until a human cancels it. Only the error outcome_unknown can mean this order was placed. Needs scope vps.order.",
        inputSchema: orderInput, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    }, (input) => toolResult(() => orderVps(gate, vps, agentId, input)));
    return server;
}

/** Places one order: reserves its price against the key's spend limit, re-checks the live price, then sends it under the audit event's id. */
function orderVps(gate: AgentGate, vps: AgentVpsManager, agentId: string, { idempotencyKey, ...order }: OrderInput): Promise<OrderResult> {
    const { providerId: provider, planId, regionId, imageId, name, reason } = order;
    const spend = { idempotencyKey, amountMicrocents: order.expectedPriceMicrocents };
    return runAuditedAction(gate, { agentId, name: "order_vps", scope: "vps.order", request: order, spend }, async (eventId) => {
        const price = await attemptRead(() => requireCurrentPrice(vps, order));
        if (price.kind !== "applied") return price;
        // Every website agent shares the website's manager key, so the event id keeps their idempotency keys apart and ties the two audit logs.
        const send = () => vps.createOrder(provider, { planId, regionId, imageId, name, reason: `[website agent ${agentId}] ${reason}` }, eventId);
        // No log here: `runAuditedAction` logs every unclear outcome with its event id.
        return attemptWrite(send, () => undefined);
    });
}

/** Refuses an order whose plan is not offered, has no known price or no longer costs what the agent read. */
async function requireCurrentPrice(vps: AgentVpsManager, order: Omit<OrderInput, "idempotencyKey">): Promise<void> {
    // `true` bypasses the manager's cached prices.
    const { items } = await vps.listPlans(order.providerId, true, neverAborted());
    const plan = items.find((offer) => offer.planId === order.planId && offer.regionId === order.regionId);
    if (plan === undefined) throw new AgentActionError("not_allowlisted", "This plan and region are not offered; read list_vps_plans.");
    if (plan.price === null) throw new AgentActionError("price_unknown", "The vendor gives no price for this plan, so an agent cannot order it.");
    if (plan.price.amountMicrocents !== order.expectedPriceMicrocents) throw new AgentActionError("price_changed", "The plan's price is not the expected one; read list_vps_plans again.");
}

/** A signal for reads that outlive an agent's disconnect, so it neither half-checks an order nor is recorded as our error; the manager client's timeout still applies.
 * Made per call because a Worker cannot share one between requests. */
function neverAborted(): AbortSignal {
    return new AbortController().signal;
}

/** Runs a read; any failure is a refusal, since a read never leaves a vendor change behind, and an unexpected one is logged. */
async function attemptRead<T>(read: () => Promise<T>): Promise<WriteOutcome<T>> {
    try {
        return { kind: "applied", result: await read() };
    } catch (cause) {
        const expected = cause instanceof AgentActionError || cause instanceof VpsManagerError;
        if (!expected) console.error("Agent read failed unexpectedly", cause);
        return { kind: "refused", error: cause instanceof Error ? cause : new Error("The read failed.", { cause }) };
    }
}

/** Renders an action as an MCP tool result: JSON text, or an error with its closed code.
 * A failure without one is a bug that may have hit a running action, so it is logged and never reported as harmless. */
async function toolResult(run: () => Promise<unknown>) {
    try {
        return { content: [{ type: "text" as const, text: JSON.stringify(await run()) }] };
    } catch (error) {
        if (error instanceof AgentActionError) return errorResult(error.code, error.message);
        console.error("Agent tool call failed", error);
        return errorResult("outcome_unknown", "The action failed unexpectedly and may have been applied; do not repeat it without a human.");
    }
}

/** An MCP tool error with its closed code and message as JSON text. */
function errorResult(code: string, message: string) {
    return { content: [{ type: "text" as const, text: JSON.stringify({ error: code, message }) }], isError: true };
}
