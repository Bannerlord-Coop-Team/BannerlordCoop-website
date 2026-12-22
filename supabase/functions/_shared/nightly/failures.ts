import { driverCode } from "./database.ts";
import { errorJson, GatewayError, json } from "./http.ts";
import type { GatewayLog } from "./log.ts";

// How both gateway versions answer and log a failed request: codes and error classes only, never other error text.

/** A snake_case error code this code base throws as a plain Error's message; any other message is never logged. */
const SAFE_ERROR_CODE_PATTERN = /^[a-z0-9_]{1,64}$/;
/** What `failureOrigin` can name: an error class or one of those codes; anything else is never logged. */
const ORIGIN_PATTERN = /^[A-Za-z0-9_]{1,64}$/;

/** Maps a gateway error to its JSON envelope and anything else to a `500 internal_error`, logging either as `event`. */
export function failureResponse(event: string, request: Request, error: unknown, log: GatewayLog): Response {
    const failure = { event, path: new URL(request.url).pathname };
    if (error instanceof GatewayError) {
        log({ ...failure, error: error.code, ...error.upstream });
        return errorJson(error);
    }
    log({ ...failure, error: "internal_error", ...unexpectedCause(error) });
    return json({ error: "internal_error" }, 500);
}

/** Describes an unexpected failure by error class, safe snake_case message, origin and driver code only, never other text. */
export function unexpectedCause(error: unknown): { cause: string; message?: string; origin?: string; code?: string; sqlstate?: string } {
    return { cause: errorClass(error), ...safeMessage(error), ...originOf(error), ...driverCode(error) };
}

/** Names the failure an error wraps, for its `origin`: the wrapped error's safe code when it has one, else its class. */
export function failureOrigin(wrapped: unknown): string {
    return safeMessage(wrapped).message ?? errorClass(wrapped);
}

/** A thrown value's error class, or its type when it is no Error. */
function errorClass(error: unknown): string {
    return error instanceof Error ? error.name : typeof error;
}

/** The `origin` of an error that has one, set with `failureOrigin`. */
function originOf(error: unknown): { origin?: string } {
    if (!(error instanceof Error) || !("origin" in error)) return {};
    const { origin } = error;
    return typeof origin === "string" && ORIGIN_PATTERN.test(origin) ? { origin } : {};
}

/** The error's message only when it is one of the gateway's own snake_case codes, like `postgres_integer_out_of_range`. */
function safeMessage(error: unknown): { message?: string } {
    if (!(error instanceof Error) || !SAFE_ERROR_CODE_PATTERN.test(error.message)) return {};
    return { message: error.message };
}
