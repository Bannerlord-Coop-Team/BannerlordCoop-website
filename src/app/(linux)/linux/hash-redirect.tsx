"use client";

import { useEffect } from "react";
import { pathForLegacyHash } from "./guide-model";

function decodeHashId(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

/** Opens the hashed element, including a closed checklist stage that contains it. */
function revealHashTarget() {
    const raw = (location.hash || "").slice(1);
    if (!raw) return;
    const id = decodeHashId(raw);
    const el = document.getElementById(id);
    if (!el) return;
    let node: HTMLElement | null = el;
    while (node) {
        if (node.tagName === "DETAILS") (node as HTMLDetailsElement).open = true;
        node = node.parentElement;
    }
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    requestAnimationFrame(() => {
        el.scrollIntoView();
        root.style.scrollBehavior = previous;
    });
}

/** Sends a first-generation hash route to its path, then reveals in-page anchors. */
export function HashRedirect() {
    useEffect(() => {
        const target = pathForLegacyHash(location.hash);
        if (target) {
            const url = new URL(target, location.origin);
            if (url.pathname !== location.pathname || (url.hash && url.hash !== location.hash)) {
                location.replace(target);
                return;
            }
        }
        revealHashTarget();
        addEventListener("hashchange", revealHashTarget);
        return () => removeEventListener("hashchange", revealHashTarget);
    }, []);
    return null;
}
