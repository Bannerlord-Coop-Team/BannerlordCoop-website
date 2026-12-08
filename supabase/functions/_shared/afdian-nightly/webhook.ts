import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isRecord } from "../dto-validation.ts";
import { readBoundedText, RequestTooLargeError } from "../edge-http.ts";
import { NIGHTLY_SERVER_REPOSITORY } from "./github.ts";

const NIGHTLY_WORKFLOW_PATH = ".github/workflows/package-nightly.yml";
const MAXIMUM_BODY_BYTES = 262_144;
const MINIMUM_SECRET_LENGTH = 32;

/** Accepts signed GitHub `workflow_run` deliveries and starts the Afdian post for each successful nightly run. */
export function createAfdianNightlyWebhookHandler(options: {
    webhookSecret: string;
    post: (runId: number) => Promise<void>;
    waitUntil: (task: Promise<void>) => void;
}): (request: Request) => Promise<Response> {
    if (options.webhookSecret.length < MINIMUM_SECRET_LENGTH) throw new Error("AFDIAN_NIGHTLY_WEBHOOK_SECRET is too short");
    return async (request) => {
        if (request.method !== "POST") return Response.json({ code: "method_not_allowed" }, { status: 405 });
        let body: string;
        try {
            body = await readBoundedText(request, MAXIMUM_BODY_BYTES);
        } catch (error) {
            if (error instanceof RequestTooLargeError) return Response.json({ code: "payload_too_large" }, { status: 413 });
            throw error;
        }
        if (!signatureMatches(body, request.headers.get("x-hub-signature-256"), options.webhookSecret)) {
            return Response.json({ code: "unauthorized" }, { status: 401 });
        }
        const runId = successfulNightlyRunId(request.headers.get("x-github-event"), body);
        if (runId === null) return Response.json({ code: "ignored" });
        // GitHub waits only 10 seconds for a reply, so the post finishes after the response.
        options.waitUntil(options.post(runId));
        return Response.json({ code: "accepted", runId }, { status: 202 });
    };
}

/** Returns the run id of a completed, successful, dispatched nightly packaging run, or null for any other delivery. */
export function successfulNightlyRunId(event: string | null, body: string): number | null {
    if (event !== "workflow_run") return null;
    let payload: unknown;
    try { payload = JSON.parse(body); } catch { return null; }
    if (!isRecord(payload) || payload.action !== "completed" || !isRecord(payload.repository) || !isRecord(payload.workflow_run)) return null;
    const run = payload.workflow_run;
    const isNightly = payload.repository.full_name === NIGHTLY_SERVER_REPOSITORY && run.path === NIGHTLY_WORKFLOW_PATH
        && run.event === "workflow_dispatch" && run.conclusion === "success";
    if (!isNightly || typeof run.id !== "number" || !Number.isSafeInteger(run.id) || run.id <= 0) return null;
    return run.id;
}

// Checks GitHub's `sha256=<hex>` HMAC of the raw body, comparing fixed-length digests in constant time.
function signatureMatches(body: string, header: string | null, secret: string): boolean {
    const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const digest = (value: string) => createHash("sha256").update(value).digest();
    return timingSafeEqual(digest(header ?? ""), digest(expected));
}
