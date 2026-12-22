"use client";

import { revokeAgentKey } from "@/app/admin/agents/actions";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { actionButtonClass, CardTable, cellClass, enumLabel } from "@/app/components/admin/vps-manager/presentation";
import type { AgentOverview } from "@/app/lib/agents/agent-access";
import { useActionState } from "react";
import { formatUsdMicrocents } from "../../../../../supabase/functions/_shared/vps-manager-money";

type Agent = AgentOverview["agents"][number];

/** Lists every key, revoked and expired ones included, with its issuer, limits and a revoke button. */
export function AgentKeyList({ agents, adminNames }: { agents: readonly Agent[]; adminNames: Readonly<Record<string, string>> }) {
    return (
        <section aria-labelledby="agent-keys" className="border border-white/10 bg-surface p-5">
            <h2 id="agent-keys" className="mb-3 font-display text-xl font-semibold text-foreground">Agent keys</h2>
            {agents.length === 0 && <p className="text-sm text-foreground-muted">No keys issued yet.</p>}
            {agents.length > 0 && (
                <CardTable columns={["Agent", "Scopes", "Spent / limit", "Issued by", "Expires", "Status", ""]}>
                    {agents.map((agent) => (
                        <tr key={agent.id}>
                            <td className={cellClass}>{agent.name}<div className="font-mono text-xs text-foreground-muted">{agent.id}</div></td>
                            <td className={cellClass}>{agent.scopes.join(", ")}</td>
                            <td className={cellClass}>{agent.spendLimitMicrocents === 0 ? "—" : `${formatUsdMicrocents(agent.spentMicrocents)} / ${formatUsdMicrocents(agent.spendLimitMicrocents)}`}</td>
                            <td className={cellClass}>{adminNames[agent.createdBy] ?? agent.createdBy}</td>
                            <td className={cellClass}><LocalDateTime value={agent.expiresAt} /></td>
                            <td className={cellClass}>{enumLabel(agent.status)}</td>
                            <td className={cellClass}>{agent.revokedAt === null && <RevokeButton agent={agent} />}</td>
                        </tr>
                    ))}
                </CardTable>
            )}
        </section>
    );
}

/** Revokes one key; safe to press without a confirmation, since a replacement key can always be issued. */
function RevokeButton({ agent }: { agent: Agent }) {
    const [state, action, pending] = useActionState(revokeAgentKey, {});
    return (
        <form action={action}>
            <input type="hidden" name="agentId" value={agent.id} />
            <button type="submit" className={actionButtonClass} disabled={pending} aria-label={`Revoke ${agent.name}`}>{pending ? "Revoking…" : "Revoke"}</button>
            {state.error && <p role="alert" className="mt-1 text-xs text-red-200">{state.error}</p>}
        </form>
    );
}

/** Shows the newest audited actions of every agent. */
export function AgentActivity({ overview: { agents, events } }: { overview: AgentOverview }) {
    const names = new Map(agents.map(({ id, name }) => [id, name]));
    return (
        <section aria-labelledby="agent-activity" className="border border-white/10 bg-surface p-5">
            <h2 id="agent-activity" className="mb-3 font-display text-xl font-semibold text-foreground">Recent agent activity</h2>
            {events.length === 0 && <p className="text-sm text-foreground-muted">No agent has done anything yet.</p>}
            {events.length > 0 && (
                <CardTable columns={["Time", "Agent", "Action", "Request", "Amount", "Outcome"]}>
                    {events.map((event) => (
                        <tr key={event.id}>
                            <td className={cellClass}><LocalDateTime value={event.startedAt} /></td>
                            <td className={cellClass}>{names.get(event.agentId) ?? event.agentId}</td>
                            <td className={cellClass}>{event.action}</td>
                            <td className={`${cellClass} max-w-md break-all font-mono text-xs`}>{JSON.stringify(event.request)}</td>
                            <td className={cellClass}>{event.amountMicrocents === null ? "—" : formatUsdMicrocents(event.amountMicrocents)}</td>
                            <td className={cellClass}>{event.outcome}{event.errorCode && ` (${enumLabel(event.errorCode)})`}</td>
                        </tr>
                    ))}
                </CardTable>
            )}
        </section>
    );
}
