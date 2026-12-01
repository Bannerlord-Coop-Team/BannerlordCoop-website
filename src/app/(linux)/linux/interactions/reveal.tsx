"use client";

import { useEffect } from "react";

type LinuxRevealWindow = Window & { __linuxRevealed?: boolean };

function applyReveal() {
    const win = window as LinuxRevealWindow;
    win.__linuxRevealed = true;
    document.querySelector(".linux-backdrop-veil")?.classList.add("is-shown");
    document.documentElement.classList.add("linux-revealed");
    document.documentElement.classList.remove("linux-glass-wait");
    document.dispatchEvent(new Event("linux-guide-ready"));
}

/** Fallback if the early reveal script did not run, or ran before the veil mounted. */
export function GuideReveal() {
    useEffect(() => {
        const win = window as LinuxRevealWindow;
        if (win.__linuxRevealed) {
            applyReveal();
            return;
        }
        document.documentElement.classList.add("linux-glass-wait");
        let cancelled = false;
        const go = () => {
            if (cancelled) return;
            requestAnimationFrame(() => {
                if (!cancelled) requestAnimationFrame(applyReveal);
            });
        };
        const cap = window.setTimeout(go, 1500);
        const start = window.setTimeout(() => {
            if (document.fonts?.status === "loading") void document.fonts.ready.then(go);
            else go();
        }, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(cap);
            window.clearTimeout(start);
        };
    }, []);
    return null;
}
