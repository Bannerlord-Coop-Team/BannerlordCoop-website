"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

const REFRESH_INTERVAL_MS = 60_000;

/** Refreshes the no-store server data while the directory is being viewed. */
export function PublicDirectoryRefresh() {
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    useEffect(() => {
        if (pending) return;
        let lastRefresh = Date.now();
        function refresh() {
            const now = Date.now();
            if (document.visibilityState !== "visible" || now - lastRefresh < REFRESH_INTERVAL_MS) return;
            lastRefresh = now;
            startTransition(() => router.refresh());
        }
        const timer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [pending, router, startTransition]);
    return null;
}
