"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";

function parkCodeTails() {
    document.querySelectorAll<HTMLElement>(".linux-code-tail").forEach((el) => {
        if (el.getAttribute("data-parked") === "1") return;
        const holder = document.createElement("span");
        holder.className = "linux-code-tail-src";
        holder.hidden = true;
        holder.style.display = "none";
        while (el.firstChild) holder.appendChild(el.firstChild);
        el.appendChild(holder);
        el.setAttribute("data-parked", "1");
    });
}

function fillCodeTail(el: Element): boolean {
    if (document.querySelector("[popover]:popover-open")) return false;
    const figure = el.closest("figure");
    if (figure?.hasAttribute("data-collapsed")) return false;
    const holder = el.querySelector(".linux-code-tail-src");
    if (!holder) return true;
    while (holder.firstChild) el.appendChild(holder.firstChild);
    holder.remove();
    el.setAttribute("data-filled", "1");
    return true;
}

function fillAllCodeTails() {
    document.querySelectorAll(".linux-code-tail").forEach((el) => {
        fillCodeTail(el);
    });
}

function setCodeFold(figure: HTMLElement, open: boolean) {
    const btn = figure.querySelector(".code-fold");
    if (open) {
        figure.removeAttribute("data-collapsed");
        const body = figure.querySelector<HTMLElement>(".code-body");
        if (body?.hasAttribute("data-defer")) {
            body.removeAttribute("data-defer");
            body.style.containIntrinsicBlockSize = "";
        }
        figure.querySelectorAll<HTMLElement>("pre[data-raw]").forEach((pre) => {
            if (pre.getAttribute("data-filled") === "1") return;
            const raw = pre.getAttribute("data-raw");
            const code = pre.querySelector("code");
            if (raw && code && !code.textContent) {
                code.textContent = raw;
                pre.setAttribute("data-filled", "1");
            }
        });
        figure.querySelectorAll(".linux-code-tail").forEach((el) => {
            fillCodeTail(el);
        });
    } else {
        figure.setAttribute("data-collapsed", "");
    }
    if (btn) {
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        const label = open ? btn.getAttribute("data-collapse") : btn.getAttribute("data-expand");
        if (label) btn.setAttribute("aria-label", label);
    }
}

/** Parks off-screen code, fills it as it nears the viewport, and handles fold and print. */
export function GuideCodeFigures() {
    useEffect(() => {
        parkCodeTails();
        let tailsArmed = false;
        let tailObserver: IntersectionObserver | null = null;
        const watchCodeTails = () => {
            const tails = document.querySelectorAll(".linux-code-tail[data-parked]:not([data-filled])");
            if (!tails.length) return;
            if (!("IntersectionObserver" in window)) {
                fillAllCodeTails();
                return;
            }
            tailObserver = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting && fillCodeTail(entry.target)) tailObserver?.unobserve(entry.target);
                }
            }, { root: null, rootMargin: "320px 0px" });
            tails.forEach((el) => tailObserver?.observe(el));
        };
        const armCodeTails = () => {
            if (tailsArmed) return;
            tailsArmed = true;
            watchCodeTails();
        };
        const onToggleTails = () => {
            if (document.querySelector("[popover]:popover-open")) return;
            document.querySelectorAll(".linux-code-tail[data-parked]:not([data-filled])").forEach((el) => {
                const r = el.getBoundingClientRect();
                if (r.bottom > -320 && r.top < window.innerHeight + 320 && fillCodeTail(el)) {
                    try { tailObserver?.unobserve(el); } catch { /* already unobserved */ }
                }
            });
        };
        const onFoldClick = (event: MouseEvent) => {
            const btn = closestElement(event.target, ".code-fold");
            if (!btn) return;
            const figure = btn.closest("figure");
            if (figure) setCodeFold(figure as HTMLElement, figure.hasAttribute("data-collapsed"));
        };
        const expandAllCode = () => {
            document.querySelectorAll<HTMLElement>("figure[data-collapsed]").forEach((fig) => {
                fig.setAttribute("data-was-collapsed", "1");
                setCodeFold(fig, true);
            });
            fillAllCodeTails();
        };
        const restoreCodeFolds = () => {
            document.querySelectorAll<HTMLElement>("figure[data-was-collapsed]").forEach((fig) => {
                fig.removeAttribute("data-was-collapsed");
                setCodeFold(fig, false);
            });
        };
        const onReady = () => { window.setTimeout(armCodeTails, 2500); };

        document.addEventListener("toggle", onToggleTails, true);
        document.addEventListener("click", onFoldClick);
        addEventListener("beforeprint", expandAllCode);
        addEventListener("afterprint", restoreCodeFolds);
        document.addEventListener("linux-guide-ready", onReady, { once: true });
        addEventListener("scroll", armCodeTails, { once: true, passive: true, capture: true });
        addEventListener("pointerdown", armCodeTails, { once: true });
        addEventListener("keydown", armCodeTails, { once: true });

        return () => {
            tailObserver?.disconnect();
            document.removeEventListener("toggle", onToggleTails, true);
            document.removeEventListener("click", onFoldClick);
            removeEventListener("beforeprint", expandAllCode);
            removeEventListener("afterprint", restoreCodeFolds);
            document.removeEventListener("linux-guide-ready", onReady);
        };
    }, []);
    return null;
}
