"use client";

import { useEffect, useEffectEvent, useState } from "react";

// Live state is re-read every 30 s and given up after 30 minutes (UI4).
const LIVE_POLL_SECONDS = 30;
const LIVE_POLL_LIMIT_MINUTES = 30;
export const LIVE_POLL_TEXT = { every: `every ${LIVE_POLL_SECONDS} s`, limit: `${LIVE_POLL_LIMIT_MINUTES} minutes` };

/** Re-reads live state with `poll` every 30 s while `active`, stopping after 30 minutes (UI4); `expired` says it gave up. */
export function useLivePolling(active: boolean, poll: () => Promise<unknown>): { expired: boolean } {
    const [expired, setExpired] = useState(false);
    const tick = useEffectEvent(() => void poll());

    useEffect(() => {
        if (!active) return;
        const startedAt = Date.now();
        const timer = setInterval(() => {
            if (Date.now() - startedAt < LIVE_POLL_LIMIT_MINUTES * 60_000) {
                tick();
                return;
            }
            clearInterval(timer);
            setExpired(true);
        }, LIVE_POLL_SECONDS * 1000);
        return () => {
            clearInterval(timer);
            setExpired(false);
        };
    }, [active]);

    return { expired: active && expired };
}
