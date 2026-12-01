"use client";

import { useEffect } from "react";

/** Loads a deferred distro script, and marks the block failed when the request fails. */
export function GuideDistroScripts() {
    useEffect(() => {
        const markScriptFailed = (pre: HTMLElement) => {
            pre.setAttribute("data-filled", "0");
            pre.setAttribute("data-load-failed", "1");
            const copy = document.querySelector<HTMLElement>(`[data-copy="${pre.id}"]`);
            if (copy) copy.setAttribute("data-state", "failed");
        };
        const fillDistroScripts = () => {
            const id = document.documentElement.getAttribute("data-distro") || "";
            const currentFamily = document.documentElement.getAttribute("data-family") || "";
            document.querySelectorAll<HTMLElement>("pre[data-src]").forEach((pre) => {
                const panel = pre.closest(".distro-panel");
                if (panel) {
                    const token = (panel.getAttribute("data-for") || "").split(/\s+/);
                    const ok = token.includes(`script-${id}`) || (currentFamily !== "" && token.includes(`family-${currentFamily}`));
                    if (!ok) return;
                }
                if (pre.getAttribute("data-filled") === "1") return;
                const src = pre.getAttribute("data-src");
                if (!src) return;
                fetch(src).then((response) => {
                    if (!response.ok) throw new Error(String(response.status));
                    return response.text();
                }).then((text) => {
                    pre.setAttribute("data-raw", text);
                    const code = pre.querySelector("code");
                    if (code) code.textContent = text;
                    pre.setAttribute("data-filled", "1");
                    pre.removeAttribute("data-load-failed");
                }).catch(() => {
                    markScriptFailed(pre);
                });
            });
        };
        fillDistroScripts();
        const distroObserver = new MutationObserver(fillDistroScripts);
        distroObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-distro", "data-family"] });
        return () => distroObserver.disconnect();
    }, []);
    return null;
}
