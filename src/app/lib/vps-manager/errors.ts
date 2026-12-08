// The VPS Manager port's failure type and what a failed write may have done, independent of the transport (API9, UI6).
// The codes a transport gives a request that may have reached the manager without a clear answer (UI6).
const NO_CLEAR_ANSWER_CODES = new Set(["timeout", "unreachable", "invalid_response", "server_error"]);

/** A failed VPS Manager request, carrying the API's closed error code and never vendor text (API9). */
export class VpsManagerError extends Error {
    constructor(readonly code: string, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "VpsManagerError";
    }
}

/** Whether a failed write may still have been applied: no clear answer, or anything that is not a VPS Manager problem (UI6). */
export function mayHaveApplied(error: unknown): boolean {
    return !(error instanceof VpsManagerError) || NO_CLEAR_ANSWER_CODES.has(error.code);
}
