import { createVpsManagerClient, send, sendForResponse, type VpsManagerClientOptions } from "./http-client";
import type { VpsManagerReads } from "./types";

/** Implements the website's VPS Manager reads over HTTP (API2). */
export function createHttpVpsManagerReads(options: VpsManagerClientOptions): VpsManagerReads {
    const client = createVpsManagerClient(options);
    const query = (refresh: boolean) => (refresh ? { refresh: true } : {});

    return {
        listProviders: (signal) => send(client.GET("/v1/providers", { signal })),
        getProviderHealth: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/health", {
            params: { path: { providerId }, query: query(refresh) }, signal,
        })),
        listVps: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/vps", {
            params: { path: { providerId }, query: query(refresh) }, signal,
        })),
        getExpenses: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/expenses", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal,
        })),
        listInvoices: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/invoices", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal,
        })),
        getVpsHostKeys: (providerId, vpsId, signal) => send(client.GET("/v1/providers/{providerId}/vps/{vpsId}/host-keys", {
            params: { path: { providerId, vpsId } }, signal,
        })),
        listPlans: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/plans", {
            params: { path: { providerId }, query: query(refresh) }, signal,
        })),
        listOrders: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/orders", {
            params: { path: { providerId }, query: query(refresh) }, signal,
        })),
        getInvoicePdf: async (providerId, invoiceId, signal) => {
            const { data, response } = await sendForResponse(client.GET("/v1/providers/{providerId}/invoices/{invoiceId}/pdf", {
                params: { path: { providerId, invoiceId } }, parseAs: "blob", signal,
            }));
            return { blob: data, filename: attachmentFilename(response.headers.get("content-disposition"), invoiceId) };
        },
        getBalance: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/balance", {
            params: { path: { providerId }, query: query(refresh) }, signal,
        })),
        listAuditEvents: (auditQuery, signal) => send(client.GET("/v1/audit-events", { params: { query: auditQuery }, signal })),
    };
}

/** The manager's sanitized `Content-Disposition` file name, else one built from the invoice id (BIL2). */
function attachmentFilename(contentDisposition: string | null, invoiceId: string): string {
    const name = /filename="([A-Za-z0-9._-]+)"/u.exec(contentDisposition ?? "")?.[1];
    return name ?? `invoice-${invoiceId.replace(/[^A-Za-z0-9._-]/gu, "_")}.pdf`;
}
