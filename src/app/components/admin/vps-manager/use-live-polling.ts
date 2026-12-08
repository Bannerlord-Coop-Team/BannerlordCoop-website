"use client";

import { useEffect, useState } from "react";
import { usePolling } from "@/app/lib/use-polling";

// Live state is re-read every 30 s and given up 30 minutes after the episode started (UI4).
const LIVE_POLL_SECONDS = 30;
const LIVE_POLL_LIMIT_MINUTES = 30;
const IGNORE_OUTCOME = () => {};

/** Re-reads live state with `poll` every 30 s while `active` and the tab is shown, giving up 30 minutes after it started (UI4);
 * `expired` says it gave up, after `limitMinutes`. A new `episode` value (a new follow or unsettled order) starts a new poll, also after a give-up. */
export function useLivePolling(active: boolean, poll: () => Promise<unknown>, episode: unknown): { expired: boolean; limitMinutes: number } {
    const [expired, setExpired] = useState(false);

    useEffect(() => {
        if (!active) return;
        const limit = setTimeout(() => setExpired(true), LIVE_POLL_LIMIT_MINUTES * 60_000);
        return () => {
            clearTimeout(limit);
            setExpired(false);
        };
    }, [active, episode]);
    usePolling({ interval: LIVE_POLL_SECONDS * 1000, read: poll }, IGNORE_OUTCOME, { readImmediately: false, restartKey: episode, enabled: active && !expired });

    return { expired: active && expired, limitMinutes: LIVE_POLL_LIMIT_MINUTES };
}
