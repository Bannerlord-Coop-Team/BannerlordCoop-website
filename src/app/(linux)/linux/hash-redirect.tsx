"use client";

import { useEffect } from "react";
import { parseRoute, routePath, sectionIds } from "./guide-model";

/** Sends a bookmarked hash address to the matching path-based guide URL. */
export function HashRedirect() {
    useEffect(() => {
        const hash = location.hash;
        if (!hash || hash === "#start") return;
        const path = routePath(parseRoute(hash, sectionIds));
        if (path === "/linux" && (hash === "" || hash === "#start")) return;
        if (path !== location.pathname + location.search) {
            location.replace(path);
        }
    }, []);
    return null;
}
