"use client";

import { useEffect } from "react";
import { DISTRO_FAMILIES } from "../distro-choice";

/** Publishes the chosen distro on the document so CSS and script loaders can read it. */
export function GuideDistroContext({ distroId, family }: { distroId: string | null; family: string | null }) {
    useEffect(() => {
        if (!distroId) return;
        const root = document.documentElement;
        root.setAttribute("data-distro", distroId);
        const resolved = family ?? DISTRO_FAMILIES[distroId];
        if (resolved) root.setAttribute("data-family", resolved);
        return () => {
            root.removeAttribute("data-distro");
            root.removeAttribute("data-family");
        };
    }, [distroId, family]);
    return null;
}
