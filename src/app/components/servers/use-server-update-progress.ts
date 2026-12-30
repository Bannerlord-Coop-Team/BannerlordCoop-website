"use client";

import { useEffect, useEffectEvent, useReducer } from "react";
import type { BuildUpdateJob, BuildStatus } from "../../../../supabase/functions/_shared/server-build-contract";

const ACTIVE_UPDATE_JOB_STATES: readonly BuildUpdateJob["state"][] = ["queued", "running", "retry-wait"];
const POLL_MILLISECONDS = 3_000;
const POLL_WINDOW_MILLISECONDS = 15 * 60_000;

/**
 * What this page knows about the update it shows: nothing yet, an update it is following,
 * or a followed update that ended and has already refreshed the page once.
 */
export type UpdateFollow =
    | { kind: "idle" }
    | { kind: "following"; jobId: string }
    | { kind: "settled"; jobId: string };

/** Why update progress cannot be shown right now: the read failed, or the poll window passed. */
export type UpdateProgressError = "unavailable" | "paused";

/** One poll's decision: what the reducer shows and follows, and whether the effect refreshes and polls again. */
export type UpdatePollStep = {
    show: { kind: "job"; job: BuildUpdateJob } | { kind: "hidden" } | { kind: "unchanged" };
    error: UpdateProgressError | null;
    refresh: boolean;
    poll: "continue" | "stop";
    follow: UpdateFollow;
};

type UpdatePollInput = { status: BuildStatus | null; follow: UpdateFollow; now: number; deadline: number };

/**
 * Everything the hook shows and follows, kept together so a new follow target can never keep an older job on screen.
 * `generation` is explained on updateProgressReducer.
 */
export type UpdateProgressState = {
    follow: UpdateFollow;
    job: BuildUpdateJob | null;
    error: UpdateProgressError | null;
    generation: number;
};

/** A poll step from the loop started in `generation`, or a request to follow a job this page just started. */
export type UpdateProgressAction =
    | { type: "step"; generation: number; step: UpdatePollStep }
    | { type: "follow"; jobId: string };

/** The state before the first poll: nothing followed, shown or failed, in the first generation. */
export const INITIAL_UPDATE_PROGRESS_STATE: UpdateProgressState = { follow: { kind: "idle" }, job: null, error: null, generation: 0 };

/** Reads one server's update status; rejects or resolves null when the read fails. */
export type ReadBuildStatus = (serverId: string) => Promise<BuildStatus | null>;

/**
 * Decides one poll's outcome, then ends a poll that would continue once its window has passed, keeping what it shows.
 * Only a followed update reports the end as paused; a loop with nothing followed ends quietly.
 */
export function nextUpdatePollStep({ status, follow, now, deadline }: UpdatePollInput): UpdatePollStep {
    const step = decidePollStep(status, follow);
    if (step.poll === "stop" || now < deadline) return step;
    if (step.follow.kind !== "following") return { ...step, poll: "stop" };
    return { ...step, error: "paused", poll: "stop" };
}

/** Decides one poll's outcome from the latest status read (null when the read failed) and the follow state alone. */
function decidePollStep(status: BuildStatus | null, follow: UpdateFollow): UpdatePollStep {
    if (status === null) return waitStep(follow, follow.kind === "following" ? "unavailable" : null);
    const job = status.job;
    if (job && isActiveJob(job)) {
        return { show: { kind: "job", job }, error: null, refresh: false, poll: "continue", follow: { kind: "following", jobId: job.jobId } };
    }
    if (follow.kind === "following") {
        if (!job || job.jobId !== follow.jobId) return waitStep(follow, null);
        // Only the transition from following to settled refreshes the server.
        return { show: { kind: "job", job }, error: null, refresh: true, poll: "stop", follow: { kind: "settled", jobId: job.jobId } };
    }
    if (!job && follow.kind === "settled") return { show: { kind: "unchanged" }, error: null, refresh: false, poll: "stop", follow };
    // A current crash belongs on a reopened Console too. A cleared one is history even on the original page.
    const settled = follow.kind === "settled" && job?.jobId === follow.jobId && job.failureCode !== "update_launch_crash";
    if (job && (settled || (job.state === "failed" && job.failureCode === "update_launch_crash_active"))) {
        return { show: { kind: "job", job }, error: null, refresh: false, poll: "stop", follow: settled ? follow : { kind: "idle" } };
    }
    return { show: { kind: "hidden" }, error: null, refresh: false, poll: "stop", follow: { kind: "idle" } };
}

/** Tells whether a job is still in flight: queued, running or waiting to retry. */
function isActiveJob(job: BuildUpdateJob): boolean {
    return ACTIVE_UPDATE_JOB_STATES.includes(job.state);
}

/** Keeps the shown job and polls again, still following the same update, reporting the given error. */
function waitStep(follow: UpdateFollow, error: UpdateProgressError | null): UpdatePollStep {
    return { show: { kind: "unchanged" }, error, refresh: false, poll: "continue", follow };
}

/**
 * Applies a poll step only from the loop of the current generation, the one each loop starts in. Every other action starts
 * a new generation, which restarts the loop with the new follow state and makes the old loop's steps stale.
 */
export function updateProgressReducer(state: UpdateProgressState, action: UpdateProgressAction): UpdateProgressState {
    if (action.type === "follow") {
        return { follow: { kind: "following", jobId: action.jobId }, job: null, error: null, generation: state.generation + 1 };
    }
    if (action.generation !== state.generation) return state;
    const { follow, show, error } = action.step;
    const job = show.kind === "unchanged" ? state.job : show.kind === "job" ? show.job : null;
    return { ...state, follow, job, error };
}

/**
 * Follows the server's update job for the Console: reattaches after a reload and calls onFollowedUpdateEnded once
 * when a followed update ends. Each new revision restarts the poll so an update started elsewhere is picked up.
 */
export function useServerUpdateProgress(
    serverId: string,
    enabled: boolean,
    revision: string,
    readStatus: ReadBuildStatus,
    onFollowedUpdateEnded: () => void,
) {
    const [state, dispatch] = useReducer(updateProgressReducer, INITIAL_UPDATE_PROGRESS_STATE);
    // Effect events: a new reader or callback on each render does not restart the poll, and neither does a step.
    const readLatest = useEffectEvent((id: string) => readStatus(id));
    const endFollowed = useEffectEvent(() => onFollowedUpdateEnded());
    const followAtStart = useEffectEvent(() => state.follow);

    // The poll stops when no update is in flight, so a new server revision (each page refresh brings one) is what
    // wakes it to pick up an update started elsewhere, by the schedule or by hosting support.
    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        let timeout: ReturnType<typeof setTimeout>;
        const deadline = Date.now() + POLL_WINDOW_MILLISECONDS;
        // This loop belongs to the current generation; see updateProgressReducer.
        const generation = state.generation;
        let follow = followAtStart();
        // Reads the status once and applies the decided step to state, the callback and the timer.
        async function poll() {
            let status: BuildStatus | null;
            // A rejected read, such as a server action lost to the network, counts as a failed read.
            try { status = await readLatest(serverId); }
            catch { status = null; }
            if (cancelled) return;
            const step = nextUpdatePollStep({ status, follow, now: Date.now(), deadline });
            dispatch({ type: "step", generation, step });
            follow = step.follow;
            if (step.refresh) endFollowed();
            if (step.poll === "continue") timeout = setTimeout(poll, POLL_MILLISECONDS);
        }
        void poll();
        return () => { cancelled = true; clearTimeout(timeout); };
    }, [serverId, enabled, revision, state.generation]);

    /** Starts following the update this page just requested, clearing the last job and error until it appears. */
    function followJob(jobId: string) {
        dispatch({ type: "follow", jobId });
    }

    const { job, error } = state;
    const busy = job !== null && isActiveJob(job);
    return { job, error, busy, followJob };
}
