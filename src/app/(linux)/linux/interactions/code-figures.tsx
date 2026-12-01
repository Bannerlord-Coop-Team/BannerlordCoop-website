"use client";

import { useEffect } from "react";
import { closestElement } from "./dom";
import { DOM } from "./dom-contract";

declare global {
    interface Window {
        whenGuideReady?: (callback: () => void) => void;
    }
}

function setCodeFold(figure: HTMLElement, open: boolean) {
    const btn = figure.querySelector(DOM.fold);
    if (open) figure.removeAttribute(DOM.collapsed);
    else figure.setAttribute(DOM.collapsed, "");
    if (btn) {
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        const label = open ? btn.getAttribute(DOM.collapse) : btn.getAttribute(DOM.expand);
        if (label) btn.setAttribute("aria-label", label);
    }
}

/** Handles fold toggles and expands every listing for print. */
export function GuideCodeFigures() {
    useEffect(() => {
        const onFoldClick = (event: MouseEvent) => {
            const btn = closestElement(event.target, DOM.fold);
            if (!btn) return;
            const figure = btn.closest("figure");
            if (figure) setCodeFold(figure as HTMLElement, figure.hasAttribute(DOM.collapsed));
        };
        const expandAllCode = () => {
            document.querySelectorAll<HTMLElement>(`figure[${DOM.collapsed}]`).forEach((fig) => {
                fig.setAttribute(DOM.wasCollapsed, "1");
                setCodeFold(fig, true);
            });
        };
        const restoreCodeFolds = () => {
            document.querySelectorAll<HTMLElement>(`figure[${DOM.wasCollapsed}]`).forEach((fig) => {
                fig.removeAttribute(DOM.wasCollapsed);
                setCodeFold(fig, false);
            });
        };
        const arm = () => {
            document.addEventListener("click", onFoldClick);
            addEventListener("beforeprint", expandAllCode);
            addEventListener("afterprint", restoreCodeFolds);
        };
        if (window.whenGuideReady) window.whenGuideReady(arm);
        else arm();
        return () => {
            document.removeEventListener("click", onFoldClick);
            removeEventListener("beforeprint", expandAllCode);
            removeEventListener("afterprint", restoreCodeFolds);
        };
    }, []);
    return null;
}
