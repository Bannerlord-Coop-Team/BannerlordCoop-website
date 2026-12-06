import { createAfdianNightlyClient } from "../_shared/afdian-nightly/afdian.ts";
import { createGithubNightlyReleaseSource } from "../_shared/afdian-nightly/github.ts";
import { nightlyPostFailureMessage, runNightlyPost } from "../_shared/afdian-nightly/publish.ts";
import { createAfdianNightlyWebhookHandler } from "../_shared/afdian-nightly/webhook.ts";
import { denoSmtpTransport } from "../_shared/mail.ts";
import { resolveRegionAlertConfig } from "../_shared/region-alerts.ts";
import { sendSmtpMail } from "../_shared/smtp.ts";
import { REGION_ALERTS } from "../my-servers/alerts.ts";

declare const Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Response | Promise<Response>): void;
};

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

// Failure alerts share the region alert recipients and site mail account; a post that fails silently is the bug this replaces.
const alertConfig = resolveRegionAlertConfig(REGION_ALERTS, (name) => Deno.env.get(name));
if (alertConfig === null) throw new Error("SMTP_PASS is required");

const dependencies = {
    loadRelease: createGithubNightlyReleaseSource(fetch, required("GITHUB_NIGHTLY_ARTIFACTS_TOKEN")),
    afdian: createAfdianNightlyClient(fetch, required("AFDIAN_USER_ID"), required("AFDIAN_ACCESS_TOKEN")),
    alert: (runId: number, error: unknown) => sendSmtpMail(denoSmtpTransport, alertConfig.smtp, nightlyPostFailureMessage(runId, error, alertConfig)),
};

// GitHub authenticates with the webhook HMAC, not a Supabase JWT.
Deno.serve(createAfdianNightlyWebhookHandler({
    webhookSecret: required("AFDIAN_NIGHTLY_WEBHOOK_SECRET"),
    post: (runId) => runNightlyPost(runId, dependencies),
    waitUntil: (task) => EdgeRuntime.waitUntil(task),
}));

// Reads a required function secret or fails at boot.
function required(name: string) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}
