"use client";

import { useQueries, useQueryClient, type QueryKey, type UseQueryResult } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import type { ControlPlaneHostReads, VpsManagerReads } from "@/app/lib/vps-manager/types";

/** The ports the VPS pages read through; the page wires the HTTP clients and tests wire fakes. */
export type VpsReadDependencies = { manager: VpsManagerReads; controlPlane: ControlPlaneHostReads };

export const VpsReadsContext = createContext<VpsReadDependencies | null>(null);

/** Returns the wired read ports; a card rendered outside the provider is a programming error. */
export function useVpsReadDependencies(): VpsReadDependencies {
    const dependencies = useContext(VpsReadsContext);
    if (dependencies === null) throw new Error("VPS cards must render inside VpsReadsContext.");
    return dependencies;
}

/** One cached read: its key, a label for its error row, how to read it (with or without `refresh=true`) and its `asOf`. */
export type ReadDefinition<T> = {
    queryKey: QueryKey;
    label: string;
    read: (refresh: boolean, signal: AbortSignal) => Promise<T>;
    asOf?: (data: T) => string;
    staleTime?: number;
};

/** What a card shell needs from one read, independent of its data type (UI2, UI3, UI5). */
export type SourceState = {
    label: string;
    hasData: boolean;
    isFetching: boolean;
    error: Error | null;
    asOf: string | null;
    retry: () => void;
};

/** Runs one TanStack query per definition and adds a refresh that re-reads each with `refresh=true`, keeping shown data. */
export function useReads<T>(definitions: readonly ReadDefinition<T>[]) {
    const client = useQueryClient();
    const results = useQueries({
        queries: definitions.map((definition) => ({
            queryKey: definition.queryKey,
            queryFn: ({ signal }: { signal: AbortSignal }) => definition.read(false, signal),
            ...(definition.staleTime === undefined ? {} : { staleTime: definition.staleTime }),
        })),
    });
    const refresh = () => {
        for (const definition of definitions) {
            void client.fetchQuery({
                queryKey: definition.queryKey,
                queryFn: ({ signal }) => definition.read(true, signal),
                staleTime: 0,
            }).catch(() => undefined);
        }
    };
    return { data: results.map((result) => result.data), sources: results.map((result, index) => sourceState(definitions[index], result)), refresh };
}

/** Projects a query result onto the type-free state a card shell renders. */
function sourceState<T>(definition: ReadDefinition<T>, result: UseQueryResult<T>): SourceState {
    const hasData = result.data !== undefined;
    const asOf = hasData && definition.asOf ? definition.asOf(result.data as T) : hasData ? new Date(result.dataUpdatedAt).toISOString() : null;
    return {
        label: definition.label,
        hasData,
        isFetching: result.isFetching,
        error: result.isError ? result.error : null,
        asOf,
        retry: () => void result.refetch(),
    };
}
