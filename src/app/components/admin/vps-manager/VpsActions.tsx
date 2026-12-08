"use client";

import { useId, useState } from "react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus, TermResult, VpsActionRequest, VpsActionResult } from "@/app/lib/vps-manager/types";
import type { FollowState } from "@/app/lib/vps-manager/vps-action-follow";
import { isDestructive, offeredVpsActions, sendVpsAction, VPS_ACTIONS, vpsActionRefusal, type VpsActionIntent, type VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { ActionForm, OutcomeNotice } from "./ActionForm";
import { FollowStatus } from "./FollowStatus";
import { useVpsPorts } from "./ports";
import { actionButtonClass, cellClass, fieldClass } from "./presentation";
import { inventoryRead } from "./read-definitions";
import { useVpsAction } from "./use-action";
import { useHostKeyBaseline, type StartFollow } from "./use-inventory-follows";
import { useRefreshReads } from "./use-reads";

/** One inventory row's lifecycle actions (none under read-only, PRV3): which form is open, the action in flight (UI6), and starting its follow (UI4). */
export function useVpsRowActions({ provider, row, readOnly, startFollow }: { provider: ProviderStatus; row: RegisteredVps; readOnly: boolean; startFollow: StartFollow }) {
    const { vps } = row;
    const { writes } = useVpsPorts();
    const [open, setOpen] = useState<VpsActionName | null>(null);
    const [baselineError, setBaselineError] = useState<string | null>(null);
    const refreshInventory = useRefreshReads([inventoryRead(provider)]);
    const action = useVpsAction((intent: VpsActionIntent, key) => sendVpsAction(writes, intent, key), refreshInventory);
    const { hostKeys, hostKeysError, prepare } = useHostKeyBaseline(provider, vps);

    /** Reads the reinstall baseline when needed (TRM5), sends the action, and follows it unless it was refused. */
    async function submit(intent: VpsActionIntent) {
        setBaselineError(null);
        const prepared = await prepare(intent.action);
        if ("error" in prepared) {
            setBaselineError(`The current host keys could not be read, so the reinstall cannot be followed (${prepared.error}). Try again.`);
            return;
        }
        const outcome = await action.run(intent);
        if (outcome.kind === "refused") return;
        startFollow(vps, intent.action, prepared.baseline);
        setOpen(null);
    }

    return {
        offered: offeredVpsActions(provider, vps, readOnly),
        open,
        setOpen,
        submit,
        busy: action.pending,
        last: action.last,
        baselineError,
        hostKeys,
        hostKeysError,
    };
}

type RowActions = ReturnType<typeof useVpsRowActions>;

/** The row's action buttons, one per declared capability; disabled while an action is in flight (UI6). */
export function VpsActionButtons({ actions }: { actions: RowActions }) {
    if (actions.offered.length === 0) return <span className="text-foreground-muted">—</span>;
    return (
        <div className="flex flex-wrap gap-1.5">
            {actions.offered.map((name) => (
                <button key={name} type="button" className={actionButtonClass} disabled={actions.busy}
                    aria-expanded={actions.open === name} onClick={() => actions.setOpen(actions.open === name ? null : name)}>
                    {VPS_ACTIONS[name].label}
                </button>
            ))}
        </div>
    );
}

/** The table row under a VPS with its open confirm form, the action in flight, its outcome and its follow's progress; none when all are empty. */
export function VpsActionPanelRow({ provider, row, actions, follow, colSpan }: { provider: ProviderStatus; row: RegisteredVps; actions: RowActions; follow: FollowState | undefined; colSpan: number }) {
    const { open, busy, last, baselineError, hostKeys, hostKeysError } = actions;
    if (open === null && !busy && last === null && baselineError === null && follow === undefined) return null;
    return (
        <tr>
            <td colSpan={colSpan} className={cellClass}>
                <div className="grid gap-2 py-1">
                    {open !== null && <ConfirmVpsAction key={open} name={open} provider={provider} row={row} actions={actions} />}
                    {busy && <p role="status" className="text-xs text-foreground-muted">Sending and re-reading the vendor state…</p>}
                    {baselineError && <p role="alert" className="text-xs text-red-200">{baselineError}</p>}
                    <OutcomeNotice last={last} applied={appliedText} check={(intent) => VPS_ACTIONS[intent.action].check} />
                    <FollowStatus state={follow} hostKeys={hostKeys} hostKeysError={hostKeysError} status={row.vps.status} />
                </div>
            </td>
        </tr>
    );
}

/** The confirm form for one action: typed VPS name for cancel and reinstall (TRM3), an image for reinstall (TRM5), refused for CP hosts (TRM2). */
function ConfirmVpsAction({ name, provider, row, actions }: { name: VpsActionName; provider: ProviderStatus; row: RegisteredVps; actions: RowActions }) {
    const id = useId();
    const [imageId, setImageId] = useState(provider.imageIds[0] ?? "");
    const { vps, registration } = row;
    const onSubmit = (reason: string) => void actions.submit(actionIntent(name, { providerId: provider.id, vpsId: vps.id, reason }, imageId));
    const { label, needsImage } = VPS_ACTIONS[name];
    return (
        <ActionForm label={`${label} ${vps.name}`} confirm={nameConfirmation(name, vps.name)} submitLabel={label} pending={actions.busy}
            blocked={vpsActionRefusal(name, registration, provider.imageIds)} onSubmit={onSubmit} onCancel={() => actions.setOpen(null)}>
            {needsImage && (
                <label htmlFor={`${id}-image`} className="text-foreground-muted">Image (wipes the disk)
                    <select id={`${id}-image`} className={fieldClass} value={imageId} onChange={(event) => setImageId(event.target.value)}>
                        {provider.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                    </select>
                </label>
            )}
        </ActionForm>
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
