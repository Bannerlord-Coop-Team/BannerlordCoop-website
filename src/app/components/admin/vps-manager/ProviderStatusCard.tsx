"use client";

import { LoaderCircle } from "lucide-react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { providerHealthRead, providersRead } from "./read-definitions";
import { cellClass, TableHead, tableClass } from "./presentation";
import { useReads } from "./use-reads";

const COLUMNS = ["Provider", "Enabled", "Health", "Last success", "Last failure", "Failures", "Last auth failure", "Credential expires", "Capabilities"];

/** Every provider's enabled flag, capabilities and credential health, plus the global read-only switch (PRV2, PRV3, PRV5). */
export function ProviderStatusCard() {
    const { data: [list], sources, refresh } = useReads([providersRead]);

    return (
        <ReadCard title="Provider status" sources={sources} onRefresh={refresh}>
            {list?.readOnly && <p className="mb-3 text-sm text-amber-300">Read-only mode is on: the VPS Manager refuses every vendor write.</p>}
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {list?.items.map((provider) => <ProviderRow key={provider.id} provider={provider} />)}
                    </tbody>
                </table>
            </div>
        </ReadCard>
    );
}

/** One provider's status row; health counters come from memory and the credential expiry from its own read. */
function ProviderRow({ provider }: { provider: ProviderStatus }) {
    const { health } = provider;
    return (
        <tr>
            <td className={cellClass}>{provider.displayName}</td>
            <td className={cellClass}>{provider.enabled ? "Yes" : "Disabled"}</td>
            <td className={cellClass}>{health.state}</td>
            <td className={cellClass}><LocalDateTime value={health.lastSuccessAt} /></td>
            <td className={cellClass}><LocalDateTime value={health.lastFailureAt} />{health.lastFailureCode && ` (${health.lastFailureCode})`}</td>
            <td className={cellClass}>{health.failureCount}</td>
            <td className={cellClass}><LocalDateTime value={health.lastAuthFailureAt} /></td>
            <td className={cellClass}>{provider.enabled ? <CredentialExpiry provider={provider} /> : "—"}</td>
            <td className={`${cellClass} text-xs text-foreground-muted`}>{provider.capabilities.join(", ") || "None"}</td>
        </tr>
    );
}

/** The vendor-reported credential expiry, read per provider so one slow vendor only delays its own cell. */
function CredentialExpiry({ provider }: { provider: ProviderStatus }) {
    const { data: [read], sources: [source] } = useReads([providerHealthRead(provider)]);
    if (source.error) {
        return (
            <span role="alert" className="text-xs text-red-200">
                {source.error.message}{" "}
                <button type="button" className="underline" onClick={source.retry} disabled={source.isFetching}>Retry</button>
            </span>
        );
    }
    if (!read) return <LoaderCircle aria-label="Loading credential expiry" className="size-3.5 animate-spin" />;
    return <LocalDateTime value={read.credentialExpiresAt} empty="None reported" />;
}
