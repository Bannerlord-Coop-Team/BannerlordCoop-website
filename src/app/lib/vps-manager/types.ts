import type { components } from "./api/schema";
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
export type AccountBalance = Schemas["AccountBalance"];
export type ActionType = Schemas["ActionType"];
export type AuditEventPage = Schemas["AuditEventPage"];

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
};

/** One VPS the control plane has registered, keyed as the manager keys VPSs (INV2), with its occupied slot count. */
export type ControlPlaneHost = { providerId: string; vendorId: string; occupiedSlots: number };

/** The control-plane host list read, as the VPS pages need it. */
export type ControlPlaneHostReads = { listHosts(signal: AbortSignal): Promise<ControlPlaneHost[]> };
