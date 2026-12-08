"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createControlPlaneHostReads } from "@/app/lib/vps-manager/control-plane-hosts";
import type { AdminName } from "@/app/lib/supabase/users";
import { createHttpVpsManagerReads } from "@/app/lib/vps-manager/http-reads";
import { createHttpVpsManagerWrites } from "@/app/lib/vps-manager/http-writes";
import { saveFile } from "@/app/lib/vps-manager/save-file";
import { readSupabaseAccessToken } from "@/app/lib/supabase/access-token";
import { VpsPortsContext, type VpsPorts } from "./ports";
import { VpsDashboard } from "./VpsDashboard";

// Matches the manager's 60 s read cache (PRV9); retries are the admin's choice (UI3), and focus never re-reads vendors.
const STALE_MILLISECONDS = 60_000;
// Both manager clients reach the configured manager with the signed-in admin's token (API2).
const MANAGER_OPTIONS = { configuredUrl: process.env.NEXT_PUBLIC_VPS_MANAGER_URL, accessToken: readSupabaseAccessToken };

/** Creates the query cache the VPS cards share. */
export function createVpsQueryClient(): QueryClient {
    return new QueryClient({ defaultOptions: { queries: { staleTime: STALE_MILLISECONDS, retry: false, refetchOnWindowFocus: false } } });
}

/** Wires the browser's VPS Manager read and write clients, the control-plane client and the browser download to the `view` tab's cards;
 * the shell renders before any read returns (UI2). */
export function VpsManagerPage({ view, admins }: { view?: string | string[]; admins?: readonly AdminName[] | null }) {
    const [client] = useState(createVpsQueryClient);
    const [ports] = useState<VpsPorts>(() => ({
        reads: createHttpVpsManagerReads(MANAGER_OPTIONS),
        writes: createHttpVpsManagerWrites(MANAGER_OPTIONS),
        controlPlane: createControlPlaneHostReads(readSupabaseAccessToken),
        saveFile,
    }));

    return (
        <QueryClientProvider client={client}>
            <VpsPortsContext value={ports}>
                <VpsDashboard view={view} admins={admins} />
            </VpsPortsContext>
        </QueryClientProvider>
    );
}
