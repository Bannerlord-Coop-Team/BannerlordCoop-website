"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";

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

/** Places glossary popovers next to their trigger and keeps them in the viewport. */
export function GuideTerms() {
    useEffect(() => {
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
        const onReposition = () => {
            const open = document.querySelector<HTMLElement>("[popover]:popover-open");
            if (!open?.id) return;
            const btn = document.querySelector<HTMLElement>(`[aria-controls="${open.id}"]`);
            if (btn) placeTerm(btn);
        };
        document.addEventListener("toggle", onTermToggle);
        document.addEventListener("pointerenter", onTermPointer, true);
        document.addEventListener("focusin", onTermPointer);
        document.addEventListener("click", onReposition, true);
        addEventListener("resize", onResize);
        document.addEventListener("keydown", onEscape);
        return () => {
            document.removeEventListener("toggle", onTermToggle);
            document.removeEventListener("pointerenter", onTermPointer, true);
            document.removeEventListener("focusin", onTermPointer);
            document.removeEventListener("click", onReposition, true);
            removeEventListener("resize", onResize);
            document.removeEventListener("keydown", onEscape);
        };
    }, []);
    return null;
}
