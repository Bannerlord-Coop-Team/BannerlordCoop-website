import type { WriteOutcome } from "@/app/lib/vps-manager/manager-write";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import type { AgentAction, AgentGate, Settlement } from "./agent-access";

// Runs one agent action between its audit row's start and its settlement, so nothing an agent does goes unrecorded.

/** A refusal or failure the agent is told about: a closed code and a message without vendor or database text. */
export class AgentActionError extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
        this.name = "AgentActionError";
    }
}

const DENIAL_MESSAGES = {
    key_inactive: "This agent key is revoked, expired or no longer backed by an administrator.",
    rate_limited: "This agent key made too many requests; wait a minute and try again.",
    scope_missing: "This agent key does not have the scope this tool needs; an administrator must issue a key that does.",
    idempotency_key_reused: "This idempotency key was already used for a different request; use a new one for a new intent.",
    outcome_unknown: "An earlier attempt with this idempotency key may have been applied. Check list_vps_orders for the name; do not order again without a human.",
    spend_limit_exceeded: "This order would exceed the key's spend limit; an administrator must issue a new key.",
} as const;

/** Admits the action, runs `perform` with its audit event id, settles the event and returns the result; a denial or failure throws.
 * If the action cannot be recorded first, it never runs. An unclear outcome is logged with its cause, since a human must look into it. */
export async function runAuditedAction<T>(gate: AgentGate, action: AgentAction, perform: (eventId: string) => Promise<WriteOutcome<T>>): Promise<T> {
    const admission = await gate.begin(action);
    if (admission.status === "denied") throw new AgentActionError(admission.code, DENIAL_MESSAGES[admission.code]);
    // The key is bound to this exact request, so its stored result has this action's type.
    if (admission.status === "replay") return admission.result as T;

    const outcome = await perform(admission.eventId);
    await settle(gate, admission.eventId, settlementOf(outcome, action.spend !== undefined));
    if (outcome.kind === "applied") return outcome.result;
    if (outcome.kind === "refused") throw publicError(outcome.error);
    console.error("Agent action outcome is unknown", { eventId: admission.eventId }, outcome.error);
    throw new AgentActionError("outcome_unknown", DENIAL_MESSAGES.outcome_unknown);
}

/** The audit settlement of an outcome; only a money action keeps its result, for replay. */
function settlementOf(outcome: WriteOutcome<unknown>, keepResult: boolean): Settlement {
    if (outcome.kind === "applied") return { outcome: "succeeded", result: keepResult ? outcome.result : undefined };
    if (outcome.kind === "refused") return { outcome: "failed", errorCode: publicError(outcome.error).code };
    return { outcome: "unknown", errorCode: publicError(outcome.error).code };
}

/** Records the settlement; a failure leaves the event `started`, which still holds its key and money, and must not hide the vendor's answer. */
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
    if (error instanceof VpsManagerError) return new AgentActionError(error.code, error.message);
    return new AgentActionError("internal_error", "The action failed.");
}
