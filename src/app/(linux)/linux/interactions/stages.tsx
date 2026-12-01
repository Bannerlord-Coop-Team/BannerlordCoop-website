"use client";

import { useEffect } from "react";

/** Keeps the checklist "expand all" control in sync with the stage disclosures. */
export function GuideStageFold() {
    useEffect(() => {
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
        fold?.addEventListener("click", onFoldAll);
        document.addEventListener("toggle", onStageToggle);
        syncFold();
        return () => {
            fold?.removeEventListener("click", onFoldAll);
            document.removeEventListener("toggle", onStageToggle);
        };
    }, []);
    return null;
}
