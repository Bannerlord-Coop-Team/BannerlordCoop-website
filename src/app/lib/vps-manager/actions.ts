import { VpsManagerError } from "./http-reads";

// How the website sends a VPS Manager mutation and reads its outcome (API4, UI6): one key per intent, never resent on its own.

/** What one mutation attempt ended as: applied, `outcome_unknown`, uncertain (no response or a non-problem 5xx) or refused. */
export type ActionOutcome<R> =
    | { kind: "applied"; result: R }
    | { kind: "unknown"; error: Error }
    | { kind: "uncertain"; error: Error }
    | { kind: "refused"; error: Error };

// Failures where the request may have reached the manager and the vendor may have applied it (UI6).
const UNCERTAIN_CODES = new Set(["unreachable", "timeout", "invalid_response", "server_error"]);

/** Sends one mutation and classifies its result; anything not a VPS Manager problem may have been applied, so it is uncertain. */
export async function attemptAction<R>(send: () => Promise<R>): Promise<ActionOutcome<R>> {
    try {
        return { kind: "applied", result: await send() };
    } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("The action failed.");
        if (!(cause instanceof VpsManagerError) || UNCERTAIN_CODES.has(cause.code)) return { kind: "uncertain", error };
        if (cause.code === "outcome_unknown") return { kind: "unknown", error };
        return { kind: "refused", error };
    }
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
    settle(intent: string, outcome: ActionOutcome<unknown>["kind"]): void {
        if (outcome === "applied" || outcome === "unknown") this.keys.delete(intent);
    }
}
