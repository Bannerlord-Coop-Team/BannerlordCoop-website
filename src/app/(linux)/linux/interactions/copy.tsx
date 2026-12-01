"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";

/** Copies a code block and surfaces the copied or failed state on its button. */
export function GuideCopy() {
    useEffect(() => {
        const onCopyClick = (event: MouseEvent) => {
            const button = closestElement(event.target, "[data-copy]");
            if (!button) return;
            const pre = document.getElementById(button.getAttribute("data-copy") || "");
            const failedLoad = pre?.getAttribute("data-load-failed") === "1";
            const text = !failedLoad && pre ? (pre.getAttribute("data-raw") || pre.textContent || "") : "";
            const ok = button.getAttribute("data-copied");
            const fail = button.getAttribute("data-failed");
            const live = button.querySelector(".code-copy-live");
            const done = (label: string | null, reset: number, kind: "copied" | "failed") => {
                button.setAttribute("data-state", kind);
                if (label) button.setAttribute("aria-label", label);
                if (live) live.textContent = kind === "copied" ? (label ?? "") : "";
                window.clearTimeout(Number(button.dataset.resetTimer));
                button.dataset.resetTimer = String(window.setTimeout(() => {
                    button.removeAttribute("data-state");
                    button.setAttribute("aria-label", button.getAttribute("data-label") || "");
                    if (live) live.textContent = "";
                }, reset));
            };
            if (!text || !navigator.clipboard) {
                done(fail, Number(button.getAttribute("data-reset-fail")) || 4000, "failed");
                return;
            }
            navigator.clipboard.writeText(text).then(
                () => { done(ok, Number(button.getAttribute("data-reset-ok")) || 1500, "copied"); },
                () => { done(fail, Number(button.getAttribute("data-reset-fail")) || 4000, "failed"); },
            );
        };
        document.addEventListener("click", onCopyClick);
        return () => document.removeEventListener("click", onCopyClick);
    }, []);
    return null;
}
