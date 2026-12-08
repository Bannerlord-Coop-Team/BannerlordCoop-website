import type { components } from "./api/schema";

// The VPS Manager port's failure type and what a failed write may have done, independent of the transport (API9, UI6).
type ErrorCode = components["schemas"]["ErrorCode"];

/** The codes a transport gives a request the API answered without a closed code: unconfigured, no answer, or an unclear answer. */
export type TransportCode = "not_configured" | "timeout" | "unreachable" | "invalid_response" | "server_error" | "http_error";

// The API's closed codes (API9); a record, so a schema change fails the build until this list matches it.
const ERROR_CODES: Record<ErrorCode, true> = {
    invalid_request: true, unauthenticated: true, forbidden: true, not_found: true, provider_disabled: true, capability_unsupported: true,
    read_only_mode: true, idempotency_in_flight: true, idempotency_key_reused: true, not_allowlisted: true, invoice_amount_mismatch: true,
    order_name_in_use: true, vendor_conflict: true, host_key_unavailable: true, vendor_auth_failed: true, vendor_unavailable: true,
    outcome_unknown: true, internal_error: true, provider_misconfigured: true,
};
// The codes a transport gives a request that may have reached the manager without a clear answer (UI6).
const NO_CLEAR_ANSWER_CODES: ReadonlySet<TransportCode> = new Set(["timeout", "unreachable", "invalid_response", "server_error"]);

/** A failed VPS Manager request, carrying the API's closed error code or the transport's, and never vendor text (API9). */
export class VpsManagerError extends Error {
    constructor(readonly code: ErrorCode | TransportCode, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "VpsManagerError";
    }
}

/** Whether a problem body's code is one of the API's closed codes (API9). */
export function isErrorCode(code: unknown): code is ErrorCode {
    return typeof code === "string" && Object.hasOwn(ERROR_CODES, code);
}

/** Whether a failed write may still have been applied: no clear answer, or anything that is not a VPS Manager problem (UI6). */
export function mayHaveApplied(error: unknown): boolean {
    return !(error instanceof VpsManagerError) || NO_CLEAR_ANSWER_CODES.has(error.code as TransportCode);
}
