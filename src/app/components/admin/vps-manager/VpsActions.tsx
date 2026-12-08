"use client";

import { useId, useState } from "react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus, TermResult, VpsActionResult, VpsTarget } from "@/app/lib/vps-manager/types";
import {
    destructiveActionRefusal,
    isDestructive,
    offeredVpsActions,
    reinstallImageRefusal,
    sendVpsAction,
    VPS_ACTIONS,
    type VpsActionIntent,
    type VpsActionName,
} from "@/app/lib/vps-manager/vps-lifecycle";
import { FollowStatus, useActionFollow } from "./ActionFollow";
import { ActionForm, OutcomeNotice } from "./ActionForm";
import { useVpsPorts } from "./ports";
import { actionButtonClass, fieldClass } from "./presentation";
import { useVpsAction } from "./use-action";

/** One inventory row's lifecycle actions: which form is open, and the action in flight (UI6), handed to its follow (UI4). */
export function useVpsRowActions({ provider, row, refreshInventory }: { provider: ProviderStatus; row: RegisteredVps; refreshInventory: () => Promise<boolean> }) {
    const { vps } = row;
    const { writes } = useVpsPorts();
    const [open, setOpen] = useState<VpsActionName | null>(null);
    const [baselineError, setBaselineError] = useState<string | null>(null);
    const action = useVpsAction((intent: VpsActionIntent, key) => sendVpsAction(writes, intent, key), refreshInventory);
    const follow = useActionFollow({ provider, vps, refreshInventory });

    /** Reads the reinstall baseline when needed (TRM5), sends the action, and follows it unless it was refused. */
    async function submit(intent: VpsActionIntent) {
        setBaselineError(null);
        const error = await follow.prepare(intent.action);
        if (error !== null) {
            setBaselineError(`The current host keys could not be read, so the reinstall cannot be followed (${error}). Try again.`);
            return;
        }
        const outcome = await action.run(intent);
        if (outcome.kind === "refused") return;
        follow.start(intent.action);
        setOpen(null);
    }

    return {
        offered: offeredVpsActions(provider.capabilities, vps),
        refusal: (name: VpsActionName) => destructiveActionRefusal(name, row.registration),
        open,
        setOpen,
        submit,
        busy: action.pending,
        last: action.last,
        baselineError,
        follow,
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

/** Whether the row has a form, an action in flight, an outcome or a follow to show under it. */
export function actionPanelVisible({ open, busy, last, baselineError, follow }: RowActions): boolean {
    return open !== null || busy || last !== null || baselineError !== null || follow.state !== null;
}

/** The row's open confirm form, the last action's outcome and the follow's progress. */
export function VpsActionPanel({ provider, row, actions }: { provider: ProviderStatus; row: RegisteredVps; actions: RowActions }) {
    const { open, busy, last, baselineError, follow } = actions;
    return (
        <div className="grid gap-2 py-1">
            {open !== null && <ConfirmVpsAction key={open} name={open} provider={provider} row={row} actions={actions} />}
            {busy && <p role="status" className="text-xs text-foreground-muted">Sending and re-reading the vendor state…</p>}
            {baselineError && <p role="alert" className="text-xs text-red-200">{baselineError}</p>}
            <OutcomeNotice last={last} applied={appliedText} check={(intent) => VPS_ACTIONS[intent.action].check} />
            <FollowStatus follow={follow} status={row.vps.status} />
        </div>
    );
}

/** The confirm form for one action: typed VPS name for cancel and reinstall (TRM3), an image for reinstall (TRM5), refused for CP hosts (TRM2). */
function ConfirmVpsAction({ name, provider, row, actions }: { name: VpsActionName; provider: ProviderStatus; row: RegisteredVps; actions: RowActions }) {
    const id = useId();
    const [imageId, setImageId] = useState(provider.imageIds[0] ?? "");
    const imageRefusal = name === "reinstall" ? reinstallImageRefusal(provider.imageIds) : null;
    return (
        <ActionForm
            label={`${VPS_ACTIONS[name].label} ${row.vps.name}`}
            confirm={isDestructive(name) ? { prompt: `Type ${row.vps.name} to confirm`, matches: (text) => text === row.vps.name } : undefined}
            submitLabel={VPS_ACTIONS[name].label}
            pending={actions.busy}
            blocked={actions.refusal(name) ?? imageRefusal}
            onSubmit={(reason) => void actions.submit(actionIntent(name, { providerId: provider.id, vpsId: row.vps.id, reason }, imageId))}
            onCancel={() => actions.setOpen(null)}
        >
            {name === "reinstall" && (
                <label htmlFor={`${id}-image`} className="text-foreground-muted">Image (wipes the disk)
                    <select id={`${id}-image`} className={fieldClass} value={imageId} onChange={(event) => setImageId(event.target.value)}>
                        {provider.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                    </select>
                </label>
            )}
        </ActionForm>
    );
}

/** The intent for an action on a target; only a reinstall carries its image. */
function actionIntent(action: VpsActionName, target: VpsTarget, imageId: string): VpsActionIntent {
    if (action === "reinstall") return { action, target, imageId };
    return { action, target };
}

/** Describes an applied action: a term change's result (TRM1), else when the vendor accepted it. */
function appliedText(result: TermResult | VpsActionResult) {
    if (!("changed" in result)) return <>Accepted by the vendor at <LocalDateTime value={result.acceptedAt} />.</>;
    return <>{termChangeText(result.changed)}. Term ends: <LocalDateTime value={result.termEndsAt} empty="unknown" />.</>;
}

/** Whether a term change applied, was already in place, or the vendor cannot tell (TRM1). */
function termChangeText(changed: boolean | null): string {
    if (changed === null) return "The vendor cannot tell whether anything changed";
    if (changed) return "Applied";
    return "Already in place; nothing changed";
}
