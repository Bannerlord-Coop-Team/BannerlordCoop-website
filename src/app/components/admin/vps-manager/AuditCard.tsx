"use client";

import { useState } from "react";
import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { AdminName } from "@/app/lib/supabase/users";
import { actionTypeLabel, AUDIT_ACTION_TYPES, auditUserLabel, CONTROL_PLANE_USER } from "@/app/lib/vps-manager/audit";
import type { ActionType, AuditQuery } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { auditPageRead } from "./read-definitions";
import { buttonClass, CardTable, cellClass, compactFieldClass } from "./presentation";
import { useReads, useRefreshReads } from "./use-reads";

const COLUMNS = ["Time", "User", "Action"];

/** The audit filters the admin picked; an absent field shows everything. */
type AuditFilters = Omit<AuditQuery, "cursor">;

/** A select's value as a filter: the blank "All" option clears it. */
const optional = (value: string) => value || undefined;

/** The audit log, newest first, filtered by user and action type, with names the website resolved; `admins` is null
 * when they could not be loaded, so users show by id (UI7). */
export function AuditCard({ admins }: { admins: readonly AdminName[] | null }) {
    const [filters, setFilters] = useState<AuditFilters>({});
    const [cursors, setCursors] = useState<string[]>([]);
    // The first page has no cursor; each "Load more" adds the page after the last one loaded.
    const pageQueries: AuditQuery[] = [filters, ...cursors.map((cursor) => ({ ...filters, cursor }))];
    const pages = useReads(pageQueries.map(auditPageRead));
    const refreshFirstPage = useRefreshReads([auditPageRead(filters)]);
    const events = pages.data.flatMap((page) => page?.items ?? []);
    const nextCursor = pages.data.at(-1)?.nextCursor ?? null;
    const fetching = pages.sources.some((source) => source.isFetching);
    const filter = (next: AuditFilters) => {
        setFilters(next);
        setCursors([]);
    };
    // Later pages' cursors came from the old first page, past which newer events would push some unseen, so Refresh starts over.
    const refresh = () => {
        setCursors([]);
        void refreshFirstPage();
    };

    return (
        <ReadCard title="Audit log" sources={pages.sources} onRefresh={refresh}>
            <AuditFilterForm admins={admins} filters={filters} onChange={filter} />
            {admins === null && <p className="mb-3 text-sm text-amber-300">Administrator names could not be loaded; users are shown by id.</p>}
            <CardTable columns={COLUMNS}>
                {events.map((event) => (
                    <tr key={event.id}>
                        <td className={cellClass}><LocalDateTime value={event.timestamp} /></td>
                        <td className={cellClass}>{auditUserLabel(event.user, admins)}</td>
                        <td className={cellClass}>{actionTypeLabel(event.actionType)}</td>
                    </tr>
                ))}
            </CardTable>
            {events.length === 0 && !fetching && <Empty>No audit events match these filters.</Empty>}
            {nextCursor !== null && (
                <button type="button" className={`${buttonClass} mt-3`} disabled={fetching} onClick={() => setCursors([...cursors, nextCursor])}>Load more</button>
            )}
        </ReadCard>
    );
}

/** User and action type pickers; the user list is the administrators the website knows plus the control plane. */
function AuditFilterForm({ admins, filters, onChange }: { admins: readonly AdminName[] | null; filters: AuditFilters; onChange: (filters: AuditFilters) => void }) {
    const users = [...(admins ?? [])].sort((left, right) => left.name.localeCompare(right.name));
    const pickUser = (value: string) => onChange({ ...filters, user: optional(value) });
    // The options are AUDIT_ACTION_TYPES, so a non-blank value is an ActionType.
    const pickAction = (value: string) => onChange({ ...filters, actionType: optional(value) as ActionType | undefined });
    return (
        <div className="mb-4 flex flex-wrap items-end gap-3 text-xs text-foreground-muted">
            <label className="flex flex-col gap-1">User
                <select className={compactFieldClass} value={filters.user ?? ""} onChange={(event) => pickUser(event.target.value)}>
                    <option value="">All users</option>
                    <option value={CONTROL_PLANE_USER}>{auditUserLabel(CONTROL_PLANE_USER, admins)}</option>
                    {users.map((admin) => <option key={admin.id} value={admin.id}>{admin.name}</option>)}
                </select>
            </label>
            <label className="flex flex-col gap-1">Action
                <select className={compactFieldClass} value={filters.actionType ?? ""} onChange={(event) => pickAction(event.target.value)}>
                    <option value="">All actions</option>
                    {AUDIT_ACTION_TYPES.map((actionType) => <option key={actionType} value={actionType}>{actionTypeLabel(actionType)}</option>)}
                </select>
            </label>
        </div>
    );
}
