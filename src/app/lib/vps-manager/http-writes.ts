import { createVpsManagerClient, send, type VpsManagerClientOptions } from "./http-client";
import type { VpsManagerWrites, VpsActionRequest } from "./types";

/** The body every VPS action takes: the optional reason (API8), absent when blank so `{}` binds the key. */
function reasonBody(reason: string | undefined): { reason?: string } {
    const trimmed = reason?.trim();
    return trimmed ? { reason: trimmed } : {};
}

/** Implements the website's VPS Manager mutations over HTTP, each sending the caller's `Idempotency-Key` (API4);
 * it never resends on its own (UI6). */
export function createHttpVpsManagerWrites(options: VpsManagerClientOptions): VpsManagerWrites {
    const client = createVpsManagerClient(options);
    const header = (key: string) => ({ "Idempotency-Key": key });
    const vpsParams = ({ providerId, vpsId }: VpsActionRequest, key: string) => ({ path: { providerId, vpsId }, header: header(key) });

    return {
        createOrder: (providerId, { reason, ...order }, key) => send(client.POST("/v1/providers/{providerId}/orders", {
            params: { path: { providerId }, header: header(key) }, body: { ...order, ...reasonBody(reason) }
        })),
        cancelAtTermEnd: (target, key) => send(client.POST("/v1/providers/{providerId}/vps/{vpsId}/cancel-at-term-end", {
            params: vpsParams(target, key), body: reasonBody(target.reason)
        })),
        undoCancel: (target, key) => send(client.POST("/v1/providers/{providerId}/vps/{vpsId}/undo-cancel", {
            params: vpsParams(target, key), body: reasonBody(target.reason)
        })),
        reboot: (target, key) => send(client.POST("/v1/providers/{providerId}/vps/{vpsId}/reboot", {
            params: vpsParams(target, key), body: reasonBody(target.reason)
        })),
        rescue: (target, key) => send(client.POST("/v1/providers/{providerId}/vps/{vpsId}/rescue", {
            params: vpsParams(target, key), body: reasonBody(target.reason)
        })),
        reinstall: (target, key) => send(client.POST("/v1/providers/{providerId}/vps/{vpsId}/reinstall", {
            params: vpsParams(target, key), body: { imageId: target.imageId, ...reasonBody(target.reason) }
        })),
        payInvoice: ({ providerId, invoiceId, expectedAmountMicrocents, reason }, key) => send(client.POST("/v1/providers/{providerId}/invoices/{invoiceId}/pay", {
            params: { path: { providerId, invoiceId }, header: header(key) },
            body: { expectedAmount: { amountMicrocents: expectedAmountMicrocents, currency: "USD" }, ...reasonBody(reason) },
        })),
    };
}
