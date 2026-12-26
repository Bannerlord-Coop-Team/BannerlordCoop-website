import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { CardTable, cellClass, enumLabel } from "@/app/components/admin/vps-manager/presentation";
import type { AgentOverview } from "@/app/lib/agents/agent-access";
import { formatUsdMicrocents } from "../../../../../supabase/functions/_shared/vps-manager-money";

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
