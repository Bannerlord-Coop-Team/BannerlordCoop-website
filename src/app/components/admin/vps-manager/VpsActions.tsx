"use client";

import { useId, useState, type ReactNode } from "react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus, TermResult, Vps, VpsActionRequest, VpsActionResult } from "@/app/lib/vps-manager/types";
import type { FollowState } from "@/app/lib/vps-manager/vps-action-follow";
import { isDestructive, offeredVpsActions, sendVpsAction, VPS_ACTIONS, vpsActionRefusal, type VpsActionIntent, type VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { WriteForm, OutcomeNotice } from "./WriteForm";
import { FollowStatus } from "./FollowStatus";
import { useVpsPorts } from "./ports";
import { actionButtonClass, cellClass, fieldClass } from "./presentation";
import { inventoryRead } from "./read-definitions";
import { useManagerWrite } from "./use-manager-write";
import { useHostKeyBaseline, type PrepareBaseline, type StartFollow } from "./use-inventory-follows";
import { useRefreshReads } from "./use-reads";

/** One inventory row's lifecycle actions (none under read-only, PRV3): which form is open, the action in flight (UI6), and starting its follow (UI4).
 * `prepare` reads the reinstall baseline before sending (TRM5); a failed read is noted, not followed. */
function useVpsRowActions({ provider, vps, readOnly, prepare, startFollow }: {
    provider: ProviderStatus; vps: Vps; readOnly: boolean; prepare: PrepareBaseline; startFollow: StartFollow;
}) {
    const { writes } = useVpsPorts();
    const [open, setOpen] = useState<VpsActionName | null>(null);
    const [baselineNote, setBaselineNote] = useState<string | null>(null);
    // Set from the baseline read until the follow starts, so the whole submit is one busy unit (UI6).
    const [busy, setBusy] = useState(false);
    const refreshInventory = useRefreshReads([inventoryRead(provider)]);
    const action = useManagerWrite((intent: VpsActionIntent, key) => sendVpsAction(writes, intent, key), refreshInventory);

    /** Reads the reinstall baseline when needed (TRM5), sends the action, and follows it unless it was refused or its baseline is unread;
     * the row is busy throughout, and the form keeps its reason until the action applied, so a retry is the same intent (UI6). */
    async function submit(intent: VpsActionIntent) {
        setBaselineNote(null);
        setBusy(true);
        try {
            const prepared = await prepare(intent.action);
            const { outcome } = await action.run(intent);
            if (outcome.kind === "refused") return;
            startFollow(vps, intent.action, prepared);
            if ("error" in prepared) setBaselineNote(`The host keys could not be read beforehand (${prepared.error}), so this reinstall is not followed to its new keys.`);
            if (outcome.kind === "applied") setOpen(null);
        } finally {
            setBusy(false);
        }
    }

    return { offered: offeredVpsActions(provider, vps, readOnly), open, setOpen, submit, busy, last: action.last, baselineNote };
}

/** A VPS row of `cells` with its action buttons, and below it the open confirm form, the action in flight, its outcome and its follow's progress. */
export function VpsActionRows({ provider, row, readOnly, follow, startFollow, colSpan, children: cells }: {
    provider: ProviderStatus; row: RegisteredVps; readOnly: boolean; follow: FollowState | undefined; startFollow: StartFollow; colSpan: number; children: ReactNode;
}) {
    const { vps } = row;
    const { hostKeys, hostKeysError, prepare } = useHostKeyBaseline(provider, vps);
    const { offered, open, setOpen, submit, busy, last, baselineNote } = useVpsRowActions({ provider, vps, readOnly, prepare, startFollow });
    const nothingBelowRow = open === null && !busy && last === null && baselineNote === null && follow === undefined;
    return (
        <>
            <tr aria-busy={busy}>
                {cells}
                <td className={cellClass}><VpsActionButtons offered={offered} open={open} busy={busy} onOpen={setOpen} /></td>
            </tr>
            {!nothingBelowRow && (
                <tr>
                    <td colSpan={colSpan} className={cellClass}>
                        <div className="grid gap-2 py-1">
                            {open !== null && <ConfirmVpsAction key={open} name={open} provider={provider} row={row} busy={busy} onSubmit={(intent) => void submit(intent)} onCancel={() => setOpen(null)} />}
                            {busy && <p role="status" className="text-xs text-foreground-muted">Sending and re-reading the vendor state…</p>}
                            {baselineNote && <p role="status" className="text-xs text-foreground-muted">{baselineNote}</p>}
                            <OutcomeNotice last={last} applied={appliedText} check={(intent) => VPS_ACTIONS[intent.action].check} />
                            <FollowStatus state={follow} hostKeys={hostKeys} hostKeysError={hostKeysError} status={vps.status} />
                        </div>
                    </td>
                </tr>
            )}
        </>
    );
}

/** The row's action buttons, one per declared capability; disabled while an action is in flight (UI6). */
function VpsActionButtons({ offered, open, busy, onOpen }: { offered: VpsActionName[]; open: VpsActionName | null; busy: boolean; onOpen: (name: VpsActionName | null) => void }) {
    if (offered.length === 0) return <span className="text-foreground-muted">—</span>;
    return (
        <div className="flex flex-wrap gap-1.5">
            {offered.map((name) => (
                <button key={name} type="button" className={actionButtonClass} disabled={busy} aria-expanded={open === name} onClick={() => onOpen(open === name ? null : name)}>
                    {VPS_ACTIONS[name].label}
                </button>
            ))}
        </div>
    );
}

/** The confirm form for one action: typed VPS name for cancel and reinstall (TRM3), an image for reinstall (TRM5), refused for CP hosts (TRM2). */
function ConfirmVpsAction({ name, provider, row, busy, onSubmit, onCancel }: {
    name: VpsActionName; provider: ProviderStatus; row: RegisteredVps; busy: boolean; onSubmit: (intent: VpsActionIntent) => void; onCancel: () => void;
}) {
    const id = useId();
    const [imageId, setImageId] = useState(provider.imageIds[0] ?? "");
    const { vps, registration } = row;
    const { label, needsImage } = VPS_ACTIONS[name];
    return (
        <WriteForm label={`${label} ${vps.name}`} confirm={nameConfirmation(name, vps.name)} submitLabel={label} pending={busy}
            blocked={vpsActionRefusal(name, registration, provider.imageIds)} onCancel={onCancel}
            onSubmit={(reason) => onSubmit(actionIntent(name, { providerId: provider.id, vpsId: vps.id, reason }, imageId))}>
            {needsImage && (
                <label htmlFor={`${id}-image`} className="text-foreground-muted">Image (wipes the disk)
                    <select id={`${id}-image`} className={fieldClass} value={imageId} onChange={(event) => setImageId(event.target.value)}>
                        {provider.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                    </select>
                </label>
            )}
        </WriteForm>
    );
}

/** The typed VPS name a destructive action needs (TRM3); none for the others. */
function nameConfirmation(action: VpsActionName, name: string) {
    if (!isDestructive(action)) return undefined;
    return { prompt: `Type ${name} to confirm`, matches: (typed: string) => typed === name };
}

/** The intent for an action on a target; only a reinstall carries its image. */
function actionIntent(action: VpsActionName, target: VpsActionRequest, imageId: string): VpsActionIntent {
    if (action === "reinstall") return { action, target, imageId };
    return { action, target };
}

/** Describes an applied action: a term change's result (TRM1), else when the vendor accepted it. */
function appliedText(result: TermResult | VpsActionResult) {
    if ("changed" in result) return <>{termChangeText(result.changed)}. Term ends: <LocalDateTime value={result.termEndsAt} empty="unknown" />.</>;
    return <>Accepted by the vendor at <LocalDateTime value={result.acceptedAt} />.</>;
}

/** Whether a term change applied, was already in place, or the vendor cannot tell (TRM1). */
function termChangeText(changed: boolean | null): string {
    if (changed === null) return "The vendor cannot tell whether anything changed";
    if (changed) return "Applied";
    return "Already in place; nothing changed";
}
