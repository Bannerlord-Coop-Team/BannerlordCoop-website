"use client";

import { useQueries, useQuery, useQueryClient, type QueryKey, type UseQueryResult } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import type { ControlPlaneHostReads, ProviderStatus, VpsManagerReads, VpsManagerWrites } from "@/app/lib/vps-manager/types";

/** The ports the VPS pages read and write through; the page wires the HTTP clients and tests wire fakes. */
export type VpsPorts = { manager: VpsManagerReads; writes: VpsManagerWrites; controlPlane: ControlPlaneHostReads };

export const VpsPortsContext = createContext<VpsPorts | null>(null);

/** Returns the wired ports; a card rendered outside the provider is a programming error. */
export function useVpsPorts(): VpsPorts {
    const dependencies = useContext(VpsPortsContext);
    if (dependencies === null) throw new Error("VPS cards must render inside VpsPortsContext.");
    return dependencies;
}

/** One cached read: its key, a label for its error row, how to read it (with or without `refresh=true`) and its `asOf`.
 * `staleTime` overrides the client default and also limits Refresh, for reads with a quota. */
export type ReadDefinition<T> = {
    queryKey: QueryKey;
    label: string;
    read: (refresh: boolean, signal: AbortSignal) => Promise<T>;
    asOf?: (data: T) => string;
    staleTime?: number;
};

/** Builds a read from the wired ports, so cards name reads without handling the ports themselves. */
export type ReadFactory<T> = (dependencies: VpsPorts) => ReadDefinition<T>;

/** What a card shell needs from one read, independent of its data type (UI2, UI3, UI5). */
export type SourceState = {
    label: string;
    hasData: boolean;
    isFetching: boolean;
    error: Error | null;
    asOf: string | null;
    retry: () => void;
};

/** The sources and refresh a card shell takes; refresh settles once every re-read has, true when all succeeded. */
export type CardReads = { sources: SourceState[]; refresh: () => Promise<boolean> };

/** Returns a refresh that re-reads each read with `refresh=true` into its cache entry, without subscribing the caller,
 * so an action can refetch the cards it affects (UI6). */
export function useRefreshReads<T>(factories: readonly ReadFactory<T>[]): () => Promise<boolean> {
    const client = useQueryClient();
    const dependencies = useVpsPorts();
    const definitions = factories.map((factory) => factory(dependencies));
    return async () => {
        const results = await Promise.allSettled(definitions.map((definition) => client.fetchQuery({
            queryKey: definition.queryKey,
            queryFn: ({ signal }) => definition.read(true, signal),
            staleTime: definition.staleTime ?? 0,
        })));
        // A failure is also kept on its query and shown by its card.
        return results.every((result) => result.status === "fulfilled");
    };
}

/** Runs one read only once `enabled`, for reads with a cost such as a host-key scan; its card shows its own error. */
export function useOnDemandRead<T>(factory: ReadFactory<T>, enabled: boolean): UseQueryResult<T> {
    const definition = factory(useVpsPorts());
    return useQuery({ queryKey: definition.queryKey, queryFn: ({ signal }) => definition.read(false, signal), enabled, retry: false });
}

/** Runs one TanStack query per read and adds a refresh that re-reads each with `refresh=true`, keeping shown data. */
export function useReads<T>(factories: readonly ReadFactory<T>[]): CardReads & { data: (T | undefined)[] } {
    const dependencies = useVpsPorts();
    const definitions = factories.map((factory) => factory(dependencies));
    const refresh = useRefreshReads(factories);
    const results = useQueries({
        queries: definitions.map((definition) => ({
            queryKey: definition.queryKey,
            queryFn: ({ signal }: { signal: AbortSignal }) => definition.read(false, signal),
            // Spread only when set: an explicit undefined would replace the client's default stale time.
            ...(definition.staleTime === undefined ? {} : { staleTime: definition.staleTime }),
        })),
    });
    return { data: results.map((result) => result.data), sources: results.map((result, index) => sourceState(definitions[index], result)), refresh };
}

/** Runs one read per provider and pairs each result and failure with its provider, so cards never match parallel arrays by index. */
export function useProviderReads<T>(providers: readonly ProviderStatus[], read: (provider: ProviderStatus) => ReadFactory<T>) {
    const reads = useReads(providers.map(read));
    return { ...reads, items: providers.map((provider, index) => ({ provider, data: reads.data[index], failed: reads.sources[index].error !== null })) };
}

/** Combines several reads' sources and refreshes for one card. */
export function mergeReads(...reads: CardReads[]): CardReads {
    return {
        sources: reads.flatMap((read) => read.sources),
        refresh: async () => {
            const results = await Promise.all(reads.map((read) => read.refresh()));
            return results.every(Boolean);
        },
    };
}

/** Projects a query result onto the type-free state a card shell renders. */
function sourceState<T>(definition: ReadDefinition<T>, result: UseQueryResult<T>): SourceState {
    return {
        label: definition.label,
        hasData: result.data !== undefined,
        isFetching: result.isFetching,
        error: result.isError ? result.error : null,
        asOf: readAsOf(definition, result),
        retry: () => void result.refetch(),
    };
}

/** The read's own `asOf`, else when the data arrived; null before any data. */
function readAsOf<T>(definition: ReadDefinition<T>, result: UseQueryResult<T>): string | null {
    if (result.data === undefined) return null;
    if (definition.asOf) return definition.asOf(result.data);
    return new Date(result.dataUpdatedAt).toISOString();
}
