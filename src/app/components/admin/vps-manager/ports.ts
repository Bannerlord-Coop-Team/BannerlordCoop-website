"use client";

import { createContext, useContext } from "react";
import type { ControlPlaneHostReads, VpsManagerReads, VpsManagerWrites } from "@/app/lib/vps-manager/types";

/** The ports the VPS pages read, write and save files through; the page wires the HTTP clients and the browser download, tests wire fakes. */
export type VpsPorts = {
    manager: VpsManagerReads;
    writes: VpsManagerWrites;
    controlPlane: ControlPlaneHostReads;
    saveFile: (blob: Blob, filename: string) => void;
};

export const VpsPortsContext = createContext<VpsPorts | null>(null);

/** Returns the wired ports; a card rendered outside the provider is a programming error. */
export function useVpsPorts(): VpsPorts {
    const dependencies = useContext(VpsPortsContext);
    if (dependencies === null) throw new Error("VPS cards must render inside VpsPortsContext.");
    return dependencies;
}
