"use client";

import { useEffect } from "react";
import { DISTRO_FAMILIES } from "./distro-choice";

const BACKDROP_SRC = "/images/linux/backdrop.webp";

function closestElement(target: EventTarget | null, selector: string): HTMLElement | null {
    const node = target as Element | null;
    return node?.closest?.(selector) as HTMLElement | null;
}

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

function decodeHashId(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

function placeTerm(button: HTMLElement) {
    const pop = document.getElementById(button.getAttribute("aria-controls") || "");
    if (!pop) return;
    const margin = 12;
    const offset = 8;
    pop.style.position = "fixed";
    pop.style.inset = "auto";
    pop.style.right = "auto";
    pop.style.bottom = "auto";
    pop.style.margin = "0";
    pop.style.boxSizing = "border-box";
    pop.style.height = "auto";
    pop.style.maxHeight = "none";
    pop.style.overflow = "hidden";
    pop.style.whiteSpace = "normal";
    pop.style.overflowWrap = "anywhere";
    pop.style.wordBreak = "normal";
    pop.style.textAlign = "start";
    pop.style.textTransform = "none";
    pop.style.letterSpacing = "normal";
    pop.style.lineHeight = "1.5";
    pop.style.maxWidth = "min(22rem, calc(100vw - 24px))";
    pop.style.width = "max-content";
    pop.style.left = "0px";
    pop.style.top = "0px";
    let width = pop.offsetWidth;
    let height = pop.offsetHeight;
    const roomX = window.innerWidth - margin * 2;
    if (width > roomX) {
        pop.style.width = `${roomX}px`;
        width = pop.offsetWidth;
        height = pop.offsetHeight;
    }
    const rect = button.getBoundingClientRect();
    const left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - width - margin));
    const below = rect.bottom + offset;
    const above = rect.top - height - offset;
    let top = below;
    if (below + height > window.innerHeight - margin) {
        if (above >= margin) top = above;
        else {
            const roomBelow = window.innerHeight - margin - below;
            const roomAbove = rect.top - margin * 2;
            top = roomAbove > roomBelow ? Math.max(margin, above) : below;
            if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - margin - height);
            if (top < margin) top = margin;
        }
    }
    if (height > window.innerHeight - margin * 2) {
        const maxH = Math.max(48, window.innerHeight - margin * 2);
        pop.style.maxHeight = `${maxH}px`;
        pop.style.overflowY = "auto";
        height = pop.offsetHeight;
        if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - margin - height);
        if (top < margin) top = margin;
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
}

/** Copy, folding, glossary placement, script loading, and the backdrop reveal. */
export function GuideInteractions({ distroId, family }: { distroId: string | null; family: string | null }) {
    useEffect(() => {
        if (distroId) {
            document.documentElement.setAttribute("data-distro", distroId);
            if (family ?? DISTRO_FAMILIES[distroId]) {
                document.documentElement.setAttribute("data-family", family ?? DISTRO_FAMILIES[distroId]);
            }
        }

        const layer = document.querySelector<HTMLElement>(".linux-backdrop-layer");
        const veil = document.querySelector(".linux-backdrop-veil");
        let revealed = false;
        const reveal = () => {
            if (revealed) return;
            revealed = true;
            veil?.classList.add("is-shown");
            document.documentElement.classList.remove("linux-glass-wait");
            document.dispatchEvent(new Event("linux-guide-ready"));
        };
        document.documentElement.classList.add("linux-glass-wait");
        if (layer) {
            const img = new Image();
            img.onload = reveal;
            img.onerror = reveal;
            img.src = BACKDROP_SRC;
            layer.style.backgroundImage = `url(${BACKDROP_SRC})`;
        } else {
            reveal();
        }
        const revealTimer = window.setTimeout(reveal, 2000);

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

        const termButton = (node: EventTarget | null) => closestElement(node, "[data-term]");
        const openTerm = (button: HTMLElement) => {
            const pop = document.getElementById(button.getAttribute("aria-controls") || "");
            if (pop && "showPopover" in pop && !pop.matches(":popover-open")) (pop as HTMLElement & { showPopover: () => void }).showPopover();
            button.setAttribute("aria-expanded", "true");
            placeTerm(button);
        };
        const onTermToggle = (event: Event) => {
            const pop = event.target as HTMLElement | null;
            if (!pop?.id || !pop.hasAttribute("popover")) return;
            const button = document.querySelector<HTMLElement>(`[aria-controls="${pop.id}"]`);
            if (!button) return;
            if (pop.matches(":popover-open")) {
                button.setAttribute("aria-expanded", "true");
                placeTerm(button);
            } else {
                button.setAttribute("aria-expanded", "false");
            }
        };
        const onTermPointer = (event: Event) => {
            const button = termButton(event.target);
            if (button) openTerm(button);
        };
        const onResize = () => {
            const open = document.querySelector<HTMLElement>("[popover]:popover-open");
            if (!open?.id) return;
            const btn = document.querySelector<HTMLElement>(`[aria-controls="${open.id}"]`);
            if (btn) placeTerm(btn);
        };
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            const open = document.querySelector<HTMLElement>("[popover]:popover-open");
            if (!open?.id) return;
            const id = open.id;
            if ("hidePopover" in open) (open as HTMLElement & { hidePopover: () => void }).hidePopover();
            const btn = document.querySelector<HTMLElement>(`[aria-controls="${id}"]`);
            btn?.focus();
        };
        const openLinkedStage = () => {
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
            document.documentElement.style.scrollBehavior = "auto";
            requestAnimationFrame(() => { el.scrollIntoView(); });
        };

        const fold = document.querySelector<HTMLElement>(".linux-fold");
        const stageList = () => Array.from(document.querySelectorAll<HTMLDetailsElement>("details.linux-stage"));
        const syncFold = () => {
            if (!fold) return;
            const anyClosed = stageList().some((stage) => !stage.open);
            fold.textContent = anyClosed ? fold.getAttribute("data-expand") : fold.getAttribute("data-collapse");
        };
        const onFoldAll = () => {
            if (!fold) return;
            fold.setAttribute("aria-pressed", "true");
            const stages = stageList();
            const open = stages.some((stage) => !stage.open);
            window.setTimeout(() => {
                stages.forEach((stage) => { stage.open = open; });
                syncFold();
            }, 0);
        };
        const onStageToggle = (event: Event) => {
            const target = event.target as HTMLElement | null;
            if (target?.classList?.contains("linux-stage")) syncFold();
        };

        document.addEventListener("toggle", onToggleTails, true);
        document.addEventListener("click", onFoldClick);
        addEventListener("beforeprint", expandAllCode);
        addEventListener("afterprint", restoreCodeFolds);
        document.addEventListener("linux-guide-ready", onReady, { once: true });
        addEventListener("scroll", armCodeTails, { once: true, passive: true, capture: true });
        addEventListener("pointerdown", armCodeTails, { once: true });
        addEventListener("keydown", armCodeTails, { once: true });
        document.addEventListener("click", onCopyClick);
        document.addEventListener("toggle", onTermToggle);
        document.addEventListener("pointerenter", onTermPointer, true);
        document.addEventListener("focusin", onTermPointer);
        document.addEventListener("click", () => {
            const open = document.querySelector<HTMLElement>("[popover]:popover-open");
            if (!open || !open.id) return;
            const btn = document.querySelector<HTMLElement>(`[aria-controls="${open.id}"]`);
            if (btn) placeTerm(btn);
        }, true);
        addEventListener("resize", onResize);
        document.addEventListener("keydown", onEscape);
        openLinkedStage();
        addEventListener("hashchange", openLinkedStage);
        fold?.addEventListener("click", onFoldAll);
        document.addEventListener("toggle", onStageToggle);
        syncFold();

        return () => {
            window.clearTimeout(revealTimer);
            tailObserver?.disconnect();
            distroObserver.disconnect();
            document.removeEventListener("toggle", onToggleTails, true);
            document.removeEventListener("click", onFoldClick);
            removeEventListener("beforeprint", expandAllCode);
            removeEventListener("afterprint", restoreCodeFolds);
            document.removeEventListener("linux-guide-ready", onReady);
            document.removeEventListener("click", onCopyClick);
            document.removeEventListener("toggle", onTermToggle);
            document.removeEventListener("pointerenter", onTermPointer, true);
            document.removeEventListener("focusin", onTermPointer);
            removeEventListener("resize", onResize);
            document.removeEventListener("keydown", onEscape);
            removeEventListener("hashchange", openLinkedStage);
            fold?.removeEventListener("click", onFoldAll);
            document.removeEventListener("toggle", onStageToggle);
        };
    }, [distroId, family]);

    return null;
}
