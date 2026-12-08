"use client";

import { useState } from "react";
import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { actionTypeLabel, AUDIT_ACTION_TYPES, auditUserLabel, CONTROL_PLANE_USER, type AdminName } from "@/app/lib/vps-manager/audit";
import type { ActionType } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { auditPageRead } from "./read-definitions";
import { buttonClass, cellClass, selectClass, TableHead, tableClass } from "./presentation";
import { useReads } from "./use-reads";

const COLUMNS = ["Time", "User", "Action"];

/** The audit filters the admin picked; an absent field shows everything. */
type AuditFilters = { user?: string; actionType?: ActionType };

/** The audit log, newest first, filtered by user and action type, with names the website resolved; `admins` is null
 * when they could not be loaded, so users show by id (UI7). */
export function AuditCard({ admins }: { admins: readonly AdminName[] | null }) {
    const [filters, setFilters] = useState<AuditFilters>({});
    const [cursors, setCursors] = useState<string[]>([]);
    const pages = useReads([undefined, ...cursors].map((cursor) => auditPageRead({ ...filters, ...(cursor ? { cursor } : {}) })));
    const events = pages.data.flatMap((page) => page?.items ?? []);
    const nextCursor = pages.data.at(-1)?.nextCursor ?? null;
    const fetching = pages.sources.some((source) => source.isFetching);
    const filter = (next: AuditFilters) => {
        setFilters(next);
        setCursors([]);
    };

    return (
        <ReadCard title="Audit log" sources={pages.sources} onRefresh={pages.refresh}>
            <AuditFilterForm admins={admins} filters={filters} onChange={filter} />
            {admins === null && <p className="mb-3 text-sm text-amber-300">Administrator names could not be loaded; users are shown by id.</p>}
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {events.map((event) => (
                            <tr key={event.id}>
                                <td className={cellClass}><LocalDateTime value={event.timestamp} /></td>
                                <td className={cellClass}>{auditUserLabel(event.user, admins)}</td>
                                <td className={cellClass}>{actionTypeLabel(event.actionType)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {events.length === 0 && !fetching && <Empty>No audit events match these filters.</Empty>}
            </div>
            {nextCursor !== null && (
                <button type="button" className={`${buttonClass} mt-3`} disabled={fetching} onClick={() => setCursors([...cursors, nextCursor])}>Load more</button>
            )}
        </ReadCard>
    );
}

/** User and action type pickers; the user list is the administrators the website knows plus the control plane. */
function AuditFilterForm({ admins, filters, onChange }: { admins: readonly AdminName[] | null; filters: AuditFilters; onChange: (filters: AuditFilters) => void }) {
    const users = [...(admins ?? [])].sort((left, right) => left.name.localeCompare(right.name));
    return (
        <div className="mb-4 flex flex-wrap items-end gap-3 text-xs text-foreground-muted">
            <label className="flex flex-col gap-1">User
                <select className={selectClass} value={filters.user ?? ""} onChange={(event) => onChange({ ...filters, user: event.target.value || undefined })}>
                    <option value="">All users</option>
                    <option value={CONTROL_PLANE_USER}>Control plane</option>
                    {users.map((admin) => <option key={admin.id} value={admin.id}>{admin.name}</option>)}
                </select>
            </label>
            <label className="flex flex-col gap-1">Action
                <select className={selectClass} value={filters.actionType ?? ""} onChange={(event) => onChange({ ...filters, actionType: (event.target.value || undefined) as ActionType | undefined })}>
                    <option value="">All actions</option>
                    {AUDIT_ACTION_TYPES.map((actionType) => <option key={actionType} value={actionType}>{actionTypeLabel(actionType)}</option>)}
                </select>
            </label>
        </div>
    );
}
