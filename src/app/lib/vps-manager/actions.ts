import { VpsManagerError, type TransportCode } from "./errors";

// How the website sends a VPS Manager mutation and reads its outcome (API4, UI6): one key per intent, never resent on its own.
// The codes a transport gives a request that may have reached the manager without a clear answer (UI6).
const NO_CLEAR_ANSWER_CODES: ReadonlySet<TransportCode> = new Set(["timeout", "unreachable", "invalid_response", "server_error"]);

/** What one mutation attempt ended as: applied, `outcome_unknown`, uncertain (no response or a non-problem 5xx) or refused. */
export type WriteOutcome<R> =
    | { kind: "applied"; result: R }
    | { kind: "unknown"; error: Error }
    | { kind: "uncertain"; error: Error }
    | { kind: "refused"; error: Error };

/** Sends one mutation and classifies its result by what the vendor may have done. */
export async function attemptWrite<R>(send: () => Promise<R>): Promise<WriteOutcome<R>> {
    try {
        return { kind: "applied", result: await send() };
    } catch (cause) {
        // Anything but a manager problem is unexpected here (a bug or a non-Error throw); it stays uncertain, since it may have applied.
        if (!(cause instanceof VpsManagerError)) console.error("VPS Manager write failed unexpectedly", cause);
        const error = cause instanceof Error ? cause : new Error("The action failed.", { cause });
        if (mayHaveApplied(cause)) return { kind: "uncertain", error };
        if (cause instanceof VpsManagerError && cause.code === "outcome_unknown") return { kind: "unknown", error };
        return { kind: "refused", error };
    }
}

/** Whether a failed write may still have been applied: no clear answer, or anything that is not a VPS Manager problem (UI6). */
function mayHaveApplied(error: unknown): boolean {
    return !(error instanceof VpsManagerError) || NO_CLEAR_ANSWER_CODES.has(error.code as TransportCode);
}

/** Holds one `Idempotency-Key` per intent (API4): reused on retry, replaced once the intent applied or ended `outcome_unknown`.
 * A refusal released the key's reservation and an uncertain attempt may replay, so both keep it. */
export class IntentKeys {
    private readonly keys = new Map<string, string>();

    constructor(private readonly newKey: () => string = () => crypto.randomUUID()) {}

    /** The key for this intent, created on first use. */
    keyFor(intent: string): string {
        const existing = this.keys.get(intent);
        if (existing !== undefined) return existing;
        const key = this.newKey();
        this.keys.set(intent, key);
        return key;
    }

    /** Forgets the intent's key when its outcome means the next attempt is a new intent. */
    settle(intent: string, outcome: WriteOutcome<unknown>["kind"]): void {
        if (outcome === "applied" || outcome === "unknown") this.keys.delete(intent);
    }
}
