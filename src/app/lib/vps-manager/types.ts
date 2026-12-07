import type { components } from "./api/schema";
import type { MonthRange } from "./months";

type Schemas = components["schemas"];
export type ProviderStatus = Schemas["ProviderStatus"];
export type ProviderStatusList = Schemas["ProviderStatusList"];
export type ProviderHealthRead = Schemas["ProviderHealthRead"];
export type Vps = Schemas["Vps"];
export type VpsList = Schemas["VpsList"];
export type ExpenseSummary = Schemas["ExpenseSummary"];
export type RunRateRow = Schemas["RunRateRow"];
export type InvoiceList = Schemas["InvoiceList"];
export type Invoice = Schemas["Invoice"];
export type Budget = Schemas["Budget"];
export type Money = Schemas["Money"];
export type BillingCycle = Schemas["BillingCycle"];
export type Problem = Schemas["Problem"];

/** The VPS Manager reads the website pages use; the HTTP client implements it and tests substitute a fake. */
export type VpsManagerReads = {
    listProviders(signal: AbortSignal): Promise<ProviderStatusList>;
    getProviderHealth(providerId: string, refresh: boolean, signal: AbortSignal): Promise<ProviderHealthRead>;
    listVps(providerId: string, refresh: boolean, signal: AbortSignal): Promise<VpsList>;
    getExpenses(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<ExpenseSummary>;
    listInvoices(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<InvoiceList>;
    getBudget(signal: AbortSignal): Promise<Budget>;
};

/** One VPS the control plane has registered, keyed as the manager keys VPSs (INV2), with its occupied slot count. */
export type CpHost = { providerId: string; vendorId: string; occupiedSlots: number };

/** The control-plane host list read, as the VPS pages need it. */
export type ControlPlaneHostReads = { listHosts(signal: AbortSignal): Promise<CpHost[]> };

/** A failed VPS Manager read, carrying the API's closed error code and never vendor text (API9). */
export class VpsManagerError extends Error {
    constructor(readonly code: string, message: string, readonly retryable: boolean) {
        super(message);
        this.name = "VpsManagerError";
    }
}
