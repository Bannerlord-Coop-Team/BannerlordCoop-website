import type { SmtpMessage } from "../smtp.ts";
import { AfdianPublishError, buildNightlyPost, type AfdianFailureReason, type AfdianNightlyClient } from "./afdian.ts";
import { NIGHTLY_SERVER_REPOSITORY, type NightlyReleaseSource } from "./github.ts";

/** What happened to one successful nightly packaging run. */
export type NightlyPostOutcome =
    | { outcome: "posted"; releaseDate: string; postId: string | null }
    | { outcome: "already_posted"; releaseDate: string }
    | { outcome: "no_release_artifact" };

/** Everything one run's post needs; `alert` emails the administrators about a failed run. */
export type NightlyPostDependencies = {
    loadRelease: NightlyReleaseSource;
    afdian: AfdianNightlyClient;
    alert: (runId: number, error: unknown) => Promise<void>;
};
type AlertEnvelope = { from: string; fromName?: string; recipients: readonly string[] };

const MAXIMUM_REASON_LENGTH = 300;
// What the administrator should do for each Afdian failure before redelivering the webhook.
const NEXT_STEPS: Record<AfdianFailureReason | "other", string> = {
    session_expired: "The Afdian login cookie has expired. Log in to afdian.com as the creator, copy the auth_token cookie"
        + " and set it as the AFDIAN_ACCESS_TOKEN secret of the afdian-nightly-post function.",
    rejected: "Afdian refused the post. Check the creator account on afdian.com.",
    unknown_outcome: "Afdian may have published the post anyway. Check the creator page first;"
        + " a redelivery skips the post when its title already exists.",
    other: "Nothing was posted to Afdian.",
};

/** Publishes the run's sponsor post unless it has no release artifact or Afdian already shows that day's post. */
export async function publishNightlyPost(runId: number, dependencies: Pick<NightlyPostDependencies, "loadRelease" | "afdian">): Promise<NightlyPostOutcome> {
    const release = await dependencies.loadRelease(runId);
    if (release === null) return { outcome: "no_release_artifact" };
    const post = buildNightlyPost(release);
    if (await dependencies.afdian.hasPostTitled(post.title)) return { outcome: "already_posted", releaseDate: release.releaseDate };
    return { outcome: "posted", releaseDate: release.releaseDate, postId: await dependencies.afdian.publish(post) };
}

/** Runs one post in the background: logs the outcome, and emails the administrators when it fails. */
export async function runNightlyPost(runId: number, dependencies: NightlyPostDependencies): Promise<void> {
    try {
        console.log(JSON.stringify({ event: "afdian_nightly_post", runId, ...await publishNightlyPost(runId, dependencies) }));
    } catch (error) {
        const reason = error instanceof AfdianPublishError ? error.reason : "other";
        console.error(JSON.stringify({ event: "afdian_nightly_post", runId, outcome: "failed", reason }));
        await dependencies.alert(runId, error).catch((alertError: unknown) => {
            console.error(JSON.stringify({ event: "afdian_nightly_post_alert_failed", runId, kind: alertError instanceof Error ? alertError.name : "unknown" }));
        });
    }
}

/** Builds the failure email: what failed, what to do, and how to retry with a webhook redelivery. */
export function nightlyPostFailureMessage(runId: number, error: unknown, envelope: AlertEnvelope): SmtpMessage {
    const reason = error instanceof AfdianPublishError ? error.reason : "other";
    const detail = error instanceof Error ? error.message.slice(0, MAXIMUM_REASON_LENGTH) : "unknown error";
    return {
        from: envelope.from,
        ...(envelope.fromName === undefined ? {} : { fromName: envelope.fromName }),
        to: envelope.recipients,
        subject: "[BannerlordCoop] Afdian nightly post failed",
        text: [
            `The Afdian sponsor post for nightly packaging run ${runId} was not published, so Afdian sponsors did not get this build.`, "",
            `Error: ${detail}`, "",
            NEXT_STEPS[reason], "",
            "To retry, redeliver the run's workflow_run delivery: GitHub > BannerlordCoop.DedicatedServer > Settings > Webhooks"
                + " > afdian-nightly-post > Recent Deliveries > Redeliver.",
            `Run: https://github.com/${NIGHTLY_SERVER_REPOSITORY}/actions/runs/${runId}`,
        ].join("\n"),
    };
}
