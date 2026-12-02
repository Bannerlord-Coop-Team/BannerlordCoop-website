"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";
import { DOM } from "./dom-contract";
import { popoverPosition } from "./popover-position";

/** Jumps the trigger into view. Site-wide smooth scrolling would otherwise leave it mid-animation. */
function scrollTriggerIntoView(button: HTMLElement) {
    const visible = button.getBoundingClientRect();
    if (visible.top >= 0 && visible.bottom <= window.innerHeight) return;
    try {
        button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    } catch {
        const se = document.scrollingElement || document.documentElement;
        const rect = button.getBoundingClientRect();
        if (rect.top < 0) se.scrollTop += rect.top - 12;
        else if (rect.bottom > window.innerHeight) se.scrollTop += rect.bottom - (window.innerHeight - 12);
    }
}

function placeTerm(button: HTMLElement) {
    const pop = document.getElementById(button.getAttribute("aria-controls") || "");
    if (!pop) return;
    scrollTriggerIntoView(button);
    const margin = 12;
    pop.style.width = "max-content";
    pop.style.maxHeight = "none";
    pop.style.overflowY = "";
    let width = pop.offsetWidth;
    let height = pop.offsetHeight;
    const roomX = window.innerWidth - margin * 2;
    if (width > roomX) {
        pop.style.width = `${roomX}px`;
        width = pop.offsetWidth;
        height = pop.offsetHeight;
    }
    const placed = popoverPosition({
        rect: button.getBoundingClientRect(),
        width,
        height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
    });
    if (placed.maxHeight) {
        pop.style.maxHeight = `${placed.maxHeight}px`;
        pop.style.overflowY = "auto";
        height = pop.offsetHeight;
        const again = popoverPosition({
            rect: button.getBoundingClientRect(),
            width,
            height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
        });
        pop.style.left = `${again.left}px`;
        pop.style.top = `${again.top}px`;
        return;
    }
    pop.style.left = `${placed.left}px`;
    pop.style.top = `${placed.top}px`;
}

/** Places glossary popovers next to their trigger and keeps them in the viewport. */
export function GuideTerms() {
    useEffect(() => {
        const termButton = (node: EventTarget | null) => closestElement(node, `[${DOM.term}]`);
        const openTerm = (button: HTMLElement) => {
            const pop = document.getElementById(button.getAttribute("aria-controls") || "");
            if (pop && "showPopover" in pop && !pop.matches(":popover-open")) (pop as HTMLElement & { showPopover: () => void }).showPopover();
            button.setAttribute("aria-expanded", "true");
            placeTerm(button);
        };
        const onTermBeforeToggle = (event: Event) => {
            const pop = event.target as HTMLElement | null;
            if (!pop?.id || !pop.hasAttribute("popover")) return;
            const button = document.querySelector<HTMLElement>(`[aria-controls="${pop.id}"]`);
            if (!button) return;
            const next = "newState" in event ? String((event as ToggleEvent).newState) : "";
            if (next === "open") queueMicrotask(() => placeTerm(button));
        };
        const onTermToggle = (event: Event) => {
            const pop = event.target as HTMLElement | null;
            if (!pop?.id || !pop.hasAttribute("popover")) return;
            const button = document.querySelector<HTMLElement>(`[aria-controls="${pop.id}"]`);
            if (!button) return;
            if (pop.matches(":popover-open")) {
                button.setAttribute("aria-expanded", "true");
                if (!pop.style.top) placeTerm(button);
            } else {
                button.setAttribute("aria-expanded", "false");
            }
        };
        const onTermPointer = (event: Event) => {
            const button = termButton(event.target);
            if (button) openTerm(button);
        };
        const onReposition = () => {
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
        document.documentElement.setAttribute("data-linux-terms", "ready");
        document.addEventListener("beforetoggle", onTermBeforeToggle, true);
        document.addEventListener("toggle", onTermToggle);
        document.addEventListener("pointerenter", onTermPointer, true);
        document.addEventListener("focusin", onTermPointer);
        document.addEventListener("click", onReposition, true);
        addEventListener("resize", onReposition);
        document.addEventListener("keydown", onEscape);
        return () => {
            document.documentElement.removeAttribute("data-linux-terms");
            document.removeEventListener("beforetoggle", onTermBeforeToggle, true);
            document.removeEventListener("toggle", onTermToggle);
            document.removeEventListener("pointerenter", onTermPointer, true);
            document.removeEventListener("focusin", onTermPointer);
            document.removeEventListener("click", onReposition, true);
            removeEventListener("resize", onReposition);
            document.removeEventListener("keydown", onEscape);
        };
    }, []);
    return null;
}
