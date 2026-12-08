import type { Capability, ProviderStatus } from "./types";

// The website shows each optional feature only for providers declaring its capability (PRV2).

/** Whether the provider declares the capability. */
export function declares(provider: ProviderStatus, capability: Capability): boolean {
    return provider.capabilities.includes(capability);
}

/** The given providers that declare the capability. */
export function declaring(providers: readonly ProviderStatus[], capability: Capability): ProviderStatus[] {
    return providers.filter((provider) => declares(provider, capability));
}
