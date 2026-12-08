import { isErrorCode, VpsManagerError, type TransportCode } from "./errors";

// How the website sends a VPS Manager mutation and reads its outcome (API4, UI6): one key per intent, never resent on its own.

// Each transport code's outcome: uncertain when the request may have reached the manager without a clear answer (UI6).
// A record, so a new transport code fails the build until it is classified.
const TRANSPORT_OUTCOMES: Record<TransportCode, "uncertain" | "refused"> = {
    not_configured: "refused", timeout: "uncertain", unreachable: "uncertain", invalid_response: "uncertain", server_error: "uncertain", http_error: "refused",
};

/** What one mutation attempt ended as: applied, `outcome_unknown`, uncertain (no response or a non-problem 5xx) or refused. */
export type WriteOutcome<R> =
    | { kind: "applied"; result: R }
    | { kind: "unknown"; error: Error }
    | { kind: "uncertain"; error: Error }
    | { kind: "refused"; error: Error };

/** Sends one mutation and classifies its result by what the vendor may have done; `log` reports a failure that is not a manager problem. */
export async function attemptWrite<R>(send: () => Promise<R>, log: (message: string, cause: unknown) => void = console.error): Promise<WriteOutcome<R>> {
    try {
        return { kind: "applied", result: await send() };
    } catch (cause) {
        // Anything but a manager problem is unexpected here (a bug or a non-Error throw); it stays uncertain, since it may have applied.
        if (!(cause instanceof VpsManagerError)) {
            log("VPS Manager write failed unexpectedly", cause);
            return { kind: "uncertain", error: cause instanceof Error ? cause : new Error("The action failed.", { cause }) };
        }
        if (cause.code === "outcome_unknown") return { kind: "unknown", error: cause };
        if (isErrorCode(cause.code)) return { kind: "refused", error: cause };
        return { kind: TRANSPORT_OUTCOMES[cause.code], error: cause };
    }
}

/** Holds one `Idempotency-Key` per intent, told apart by its JSON (API4): reused on retry, replaced once the intent applied or
 * ended `outcome_unknown`. A refusal released the key's reservation and an uncertain attempt may replay, so both keep it. */
export class IntentKeys {
    private readonly keys = new Map<string, string>();

    constructor(private readonly newKey: () => string = () => crypto.randomUUID()) {}

    /** The key for this intent, created on first use. */
    keyFor(intent: unknown): string {
        const signature = JSON.stringify(intent);
        const existing = this.keys.get(signature);
        if (existing !== undefined) return existing;
        const key = this.newKey();
        this.keys.set(signature, key);
        return key;
    }

    /** Forgets the intent's key when its outcome means the next attempt is a new intent. */
    settle(intent: unknown, outcome: WriteOutcome<unknown>["kind"]): void {
        if (outcome === "applied" || outcome === "unknown") this.keys.delete(JSON.stringify(intent));
    }
}
