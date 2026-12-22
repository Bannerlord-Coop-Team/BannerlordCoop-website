import type { WriteOutcome } from "@/app/lib/vps-manager/manager-write";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import type { Admission, AgentAction, AgentGate, Settlement } from "./agent-access";

// Runs one agent action between its audit row's start and its settlement, so nothing an agent does goes unrecorded.

/** A refusal or failure the agent is told about: a closed code and a message without vendor or database text. */
export class AgentActionError extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
        this.name = "AgentActionError";
    }
}

const DENIAL_MESSAGES = {
    agent_inactive: "This agent is revoked, expired or no longer backed by an administrator.",
    rate_limited: "This agent made too many requests; wait a minute and try again.",
    scope_missing: "This agent does not have the scope this tool needs; an administrator must connect it again or issue a key with that scope.",
    idempotency_key_reused: "This idempotency key was already used for a different request; use a new one for a new intent.",
    outcome_unknown: "An attempt with this idempotency key may have been applied. Check list_vps_orders for the name; do not order again without a human.",
    spend_limit_exceeded: "This order would exceed the agent's spend limit; an administrator must connect it again or issue a new key.",
} as const;

/** Admits the action, runs `perform` with its audit event id, settles the event and returns the result; a denial or failure throws.
 * If the action cannot be recorded first, it never runs. An unclear outcome is logged with its cause, since a human must look into it. */
export async function runAuditedAction<T>(gate: AgentGate, action: AgentAction, perform: (eventId: string) => Promise<WriteOutcome<T>>): Promise<T> {
    const admission = await admit(gate, action);
    if (admission.status === "denied") throw new AgentActionError(admission.code, DENIAL_MESSAGES[admission.code]);
    // The idempotency key is bound to this exact request, so its stored result has this action's type.
    if (admission.status === "replay") return admission.result as T;

    const outcome = await perform(admission.eventId);
    await settle(gate, admission.eventId, settlementOf(outcome, action.spend !== undefined));
    if (outcome.kind === "applied") return outcome.result;
    if (outcome.kind === "refused") throw publicError(outcome.error);
    console.error("Agent action outcome is unknown", { eventId: admission.eventId }, outcome.error);
    throw new AgentActionError("outcome_unknown", DENIAL_MESSAGES.outcome_unknown);
}

/** Asks the gate to admit and record the action; when that fails nothing has run yet, and the agent is told so. */
async function admit(gate: AgentGate, action: AgentAction): Promise<Admission> {
    try {
        return await gate.begin(action);
    } catch (error) {
        console.error("Agent action could not be recorded", error);
        throw new AgentActionError("internal_error", "The request could not be recorded, so nothing was done.");
    }
}

/** The audit settlement of an outcome; only a money action keeps its result, for replay. */
function settlementOf(outcome: WriteOutcome<unknown>, keepResult: boolean): Settlement {
    if (outcome.kind === "applied") return { outcome: "succeeded", result: keepResult ? outcome.result : undefined };
    if (outcome.kind === "refused") return { outcome: "failed", errorCode: publicError(outcome.error).code };
    return { outcome: "unknown", errorCode: publicError(outcome.error).code };
}

/** Records the settlement; a failure leaves the event `started`, which still holds its idempotency key and money, and must not hide the vendor's answer. */
async function settle(gate: AgentGate, eventId: string, settlement: Settlement): Promise<void> {
    try {
        await gate.finish(eventId, settlement);
    } catch (error) {
        console.error("Agent audit event could not be settled", { eventId, outcome: settlement.outcome }, error);
    }
}

/** What the agent may see of a failure: closed manager codes and our own refusals, anything else as `internal_error`. */
function publicError(error: Error): AgentActionError {
    if (error instanceof AgentActionError) return error;
    if (!(error instanceof VpsManagerError)) return new AgentActionError("internal_error", "The action failed.");
    // These concern the website's own manager key; passed on, they would read as a problem with the agent's own key or token.
    if (error.code === "unauthenticated" || error.code === "forbidden")
        return new AgentActionError("manager_access_refused", "The VPS Manager refused the website's own key; an administrator must renew it.");
    return new AgentActionError(error.code, error.message);
}
