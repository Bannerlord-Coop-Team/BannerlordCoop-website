import { createVpsManagerClient, send, type VpsManagerClientOptions } from "./http-client";
import type { VpsManagerReads } from "./types";

/** Implements the website's VPS Manager reads over HTTP (API2). */
export function createHttpVpsManagerReads(options: VpsManagerClientOptions): VpsManagerReads {
    const { client, bounded } = createVpsManagerClient(options);
    const query = (refresh: boolean) => (refresh ? { refresh: true } : {});

    return {
        listProviders: (signal) => send(client.GET("/v1/providers", { signal: bounded(signal) })),
        getProviderHealth: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/health", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        listVps: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/vps", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        getExpenses: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/expenses", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal: bounded(signal),
        })),
        listInvoices: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/invoices", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal: bounded(signal),
        })),
        getVpsHostKeys: (providerId, vpsId, signal) => send(client.GET("/v1/providers/{providerId}/vps/{vpsId}/host-keys", {
            params: { path: { providerId, vpsId } }, signal: bounded(signal),
        })),
        listPlans: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/plans", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        listOrders: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/orders", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
    };
}
