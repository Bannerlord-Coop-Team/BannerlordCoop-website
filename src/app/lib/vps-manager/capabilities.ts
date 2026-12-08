import type { Capability, ProviderStatus } from "./types";

// The website shows each optional feature only for providers declaring its capability (PRV2), and no write under read-only (PRV3).

/** Whether the provider declares the capability. */
export function declares(provider: ProviderStatus, capability: Capability): boolean {
    return provider.capabilities.includes(capability);
}

/** The given providers that declare the capability. */
export function declaring(providers: readonly ProviderStatus[], capability: Capability): ProviderStatus[] {
    return providers.filter((provider) => declares(provider, capability));
}

/** A capability that gates a vendor write, which the global read-only switch refuses (PRV3). */
export type WriteCapability = Extract<Capability, "order" | "term_control" | "undo_cancel" | "reboot" | "rescue" | "reinstall" | "pay">;

/** Whether the provider's write control may show: it declares the capability and the read-only switch is off (PRV3). */
export function canWrite(provider: ProviderStatus, capability: WriteCapability, readOnly: boolean): boolean {
    return !readOnly && declares(provider, capability);
}
