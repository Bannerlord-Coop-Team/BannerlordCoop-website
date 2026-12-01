"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";
import { COPY_RESET_MS, DOM } from "./dom-contract";

export { COPY_RESET_MS };

/** Copies a code block and surfaces the copied or failed state on its button. */
export function GuideCopy() {
    useEffect(() => {
        const onCopyClick = (event: MouseEvent) => {
            const button = closestElement(event.target, `[${DOM.copy}]`);
            if (!button) return;
            const pre = document.getElementById(button.getAttribute(DOM.copy) || "");
            const failedLoad = pre?.getAttribute(DOM.loadFailed) === "1";
            const text = !failedLoad && pre ? (pre.getAttribute(DOM.raw) || pre.textContent || "") : "";
            const ok = button.getAttribute(DOM.copied);
            const fail = button.getAttribute(DOM.failed);
            const live = button.querySelector(DOM.copyLive);
            const done = (label: string | null, reset: number, kind: "copied" | "failed") => {
                button.setAttribute("data-state", kind);
                if (label) button.setAttribute("aria-label", label);
                if (live) live.textContent = label ?? "";
                window.clearTimeout(Number(button.dataset.resetTimer));
                button.dataset.resetTimer = String(window.setTimeout(() => {
                    button.removeAttribute("data-state");
                    button.setAttribute("aria-label", button.getAttribute(DOM.label) || "");
                    if (live) live.textContent = "";
                }, reset));
            };
            if (!text || !navigator.clipboard) {
                done(fail, COPY_RESET_MS.failed, "failed");
                return;
            }
            navigator.clipboard.writeText(text).then(
                () => { done(ok, COPY_RESET_MS.copied, "copied"); },
                () => { done(fail, COPY_RESET_MS.failed, "failed"); },
            );
        };
        document.addEventListener("click", onCopyClick);
        return () => document.removeEventListener("click", onCopyClick);
    }, []);
    return null;
}
