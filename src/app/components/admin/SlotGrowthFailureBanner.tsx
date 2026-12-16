import type { HostingAdminVpsHost } from "@/app/lib/control-plane/types";
import { vpsProviderLabel } from "@/app/lib/control-plane/vps-providers";

export function SlotGrowthFailureBanner({ hosts }: { hosts: readonly HostingAdminVpsHost[] }) {
    const failures = hosts.flatMap(({ name, provider, runnerOnboarding }) => {
        if (runnerOnboarding?.failure?.kind !== "growth") return [];
        return <li key={`${provider}:${name}`}>
            <strong>{name}</strong> ({vpsProviderLabel(provider)}) · Stage <code>{runnerOnboarding.failure.progressStage ?? "unknown"}</code>
            {runnerOnboarding.errorCode && <> · Error <code>{runnerOnboarding.errorCode}</code></>}
        </li>;
    });
    if (!failures.length) return null;
    return (
        <section role="alert" aria-label="Slot growth failed" className="mt-5 border-l-2 border-gold/60 bg-gold/8 p-4 text-xs leading-5 text-foreground [overflow-wrap:anywhere]">
            <p><strong>Slot growth failed.</strong> Existing slots still serve on these hosts.</p>
            <ul className="mt-2 space-y-1">{failures}</ul>
        </section>
    );
}
