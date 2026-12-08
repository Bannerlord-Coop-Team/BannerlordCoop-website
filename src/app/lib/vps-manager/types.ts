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
export type VpsRead = Schemas["VpsRead"];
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

/** The VPS Manager reads the website pages use; the HTTP client implements it and tests substitute a fake. */
export type VpsManagerReads = {
    listProviders(signal: AbortSignal): Promise<ProviderStatusList>;
    getProviderHealth(providerId: string, refresh: boolean, signal: AbortSignal): Promise<ProviderHealthRead>;
    listVps(providerId: string, refresh: boolean, signal: AbortSignal): Promise<VpsList>;
    getExpenses(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<ExpenseSummary>;
    listInvoices(providerId: string, range: MonthRange, refresh: boolean, signal: AbortSignal): Promise<InvoiceList>;
    getVps(providerId: string, vpsId: string, refresh: boolean, signal: AbortSignal): Promise<VpsRead>;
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

/** One VPS the control plane has registered, keyed as the manager keys VPSs (INV2), with its occupied slot count. */
export type ControlPlaneHost = { providerId: string; vendorId: string; occupiedSlots: number };

/** The control-plane host list read, as the VPS pages need it. */
export type ControlPlaneHostReads = { listHosts(signal: AbortSignal): Promise<ControlPlaneHost[]> };
