import type { components } from "./api/schema";
import type { ControlPlaneHost } from "../../../../supabase/functions/_shared/vps-manager-data";
import type { AlertInvoice } from "../../../../supabase/functions/_shared/vps-renewal-alert";
import type { MonthRange } from "./months";

type Schemas = components["schemas"];
export type ProviderStatus = Schemas["ProviderStatus"];
export type ProviderStatusList = Schemas["ProviderStatusList"];
export type ProviderHealthRead = Schemas["ProviderHealthRead"];
export type Vps = Schemas["Vps"];
export type VpsBilling = Schemas["VpsBilling"];
export type VpsList = Schemas["VpsList"];
export type ExpenseSummary = Schemas["ExpenseSummary"];
export type RunRateRow = Schemas["RunRateRow"];
export type InvoiceList = Schemas["InvoiceList"];
export type BillingCycle = Schemas["BillingCycle"];
export type Capability = Schemas["Capability"];
export type HostKeys = Schemas["HostKeys"];
export type Plan = Schemas["Plan"];
export type PlanList = Schemas["PlanList"];
export type Order = Schemas["Order"];
export type OrderList = Schemas["OrderList"];
export type OrderRequest = Schemas["OrderRequest"];
export type OrderResult = Schemas["OrderResult"];
export type Invoice = Schemas["Invoice"];
export type TermResult = Schemas["TermResult"];
export type VpsActionResult = Schemas["VpsActionResult"];
export type PaymentResult = Schemas["PaymentResult"];
export type AccountBalance = Schemas["AccountBalance"];
export type ActionType = Schemas["ActionType"];
export type AuditEventPage = Schemas["AuditEventPage"];

/** Fails typecheck when the alert's hand-kept `INVOICE_STATUSES` drift from the generated `InvoiceStatus` (BIL1, TRM6). */
export const ALERT_INVOICE_STATUSES_MATCH: [Invoice["status"], AlertInvoice["status"]] extends [AlertInvoice["status"], Invoice["status"]] ? true : never = true;

/** The audit log filters and page cursor the manager accepts (UI7); an absent field is not filtered. */
export type AuditQuery = { user?: string; actionType?: ActionType; cursor?: string };

/** A downloaded invoice PDF with the file name the manager gave it (BIL2). */
export type InvoicePdf = { blob: Blob; filename: string };

/** The VPS Manager reads the website pages use; the HTTP client implements it and tests substitute a fake. */
export type VpsManagerReads = {
    listProviders(signal: AbortSignal): Promise<ProviderStatusList>;
    getProviderHealth(providerId: string, refresh: boolean, signal: AbortSignal): Promise<ProviderHealthRead>;
    listVps(providerId: string, refresh: boolean, signal: AbortSignal): Promise<VpsList>;
    getExpenses(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<ExpenseSummary>;
    listInvoices(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<InvoiceList>;
    getInvoicePdf(providerId: string, invoiceId: string, signal: AbortSignal): Promise<InvoicePdf>;
    getBalance(providerId: string, refresh: boolean, signal: AbortSignal): Promise<AccountBalance>;
    listAuditEvents(query: AuditQuery, signal: AbortSignal): Promise<AuditEventPage>;
    getVpsHostKeys(providerId: string, vpsId: string, signal: AbortSignal): Promise<HostKeys>;
    listPlans(providerId: string, refresh: boolean, signal: AbortSignal): Promise<PlanList>;
    listOrders(providerId: string, refresh: boolean, signal: AbortSignal): Promise<OrderList>;
};

/** Which VPS a lifecycle action targets, with the admin's optional reason (API8). */
export type VpsTarget = { providerId: string; vpsId: string; reason?: string };

/** The VPS Manager mutations the website sends, each with the caller's per-intent `Idempotency-Key` (API4). */
export type VpsManagerWrites = {
    createOrder(providerId: string, order: OrderRequest, key: string): Promise<OrderResult>;
    cancelAtTermEnd(target: VpsTarget, key: string): Promise<TermResult>;
    undoCancel(target: VpsTarget, key: string): Promise<TermResult>;
    reboot(target: VpsTarget, key: string): Promise<VpsActionResult>;
    rescue(target: VpsTarget, key: string): Promise<VpsActionResult>;
    reinstall(target: VpsTarget & { imageId: string }, key: string): Promise<VpsActionResult>;
    payInvoice(payment: { providerId: string; invoiceId: string; expectedAmountMicrocents: number; reason?: string }, key: string): Promise<PaymentResult>;
};

export type { ControlPlaneHost } from "../../../../supabase/functions/_shared/vps-manager-data";

/** The control-plane host list read, as the VPS pages need it. */
export type ControlPlaneHostReads = { listHosts(signal: AbortSignal): Promise<ControlPlaneHost[]> };
