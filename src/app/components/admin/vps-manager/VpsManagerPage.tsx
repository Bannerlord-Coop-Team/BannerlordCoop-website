"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createControlPlaneHostReads } from "@/app/lib/vps-manager/control-plane-hosts";
import { createHttpVpsManagerReads } from "@/app/lib/vps-manager/http-reads";
import { createHttpVpsManagerWrites } from "@/app/lib/vps-manager/http-writes";
import { readSupabaseAccessToken } from "@/app/lib/supabase/access-token";
import { VpsDashboard } from "./VpsDashboard";
import { VpsReadsContext, type VpsReadDependencies } from "./use-reads";

// Matches the manager's 60 s read cache (PRV9); retries are the admin's choice (UI3), and focus never re-reads vendors.
const STALE_MILLISECONDS = 60_000;

/** Creates the query cache the VPS cards share. */
export function createVpsQueryClient(): QueryClient {
    return new QueryClient({ defaultOptions: { queries: { staleTime: STALE_MILLISECONDS, retry: false, refetchOnWindowFocus: false } } });
}

/** Wires the browser's VPS Manager read and write clients and the control-plane client to the `view` tab's cards; the shell renders before any read returns (UI2). */
export function VpsManagerPage({ view }: { view?: string | string[] }) {
    const [client] = useState(createVpsQueryClient);
    const [dependencies] = useState<VpsReadDependencies>(() => ({
        manager: createHttpVpsManagerReads({ configuredUrl: process.env.NEXT_PUBLIC_VPS_MANAGER_URL, accessToken: readSupabaseAccessToken }),
        writes: createHttpVpsManagerWrites({ configuredUrl: process.env.NEXT_PUBLIC_VPS_MANAGER_URL, accessToken: readSupabaseAccessToken }),
        controlPlane: createControlPlaneHostReads(readSupabaseAccessToken),
    }));

    return (
        <QueryClientProvider client={client}>
            <VpsReadsContext value={dependencies}>
                <VpsDashboard view={view} />
            </VpsReadsContext>
        </QueryClientProvider>
    );
}
