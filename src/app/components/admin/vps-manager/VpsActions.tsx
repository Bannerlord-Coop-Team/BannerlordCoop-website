"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus, TermResult, VpsActionResult, VpsManagerWrites, VpsTarget } from "@/app/lib/vps-manager/types";
import {
    destructiveActionRefusal,
    fingerprints,
    followFor,
    followSettled,
    offeredVpsActions,
    type ActionFollow,
    type VpsActionName,
} from "@/app/lib/vps-manager/vps-lifecycle";
import { ActionForm, actionButtonClass, OutcomeNotice } from "./ActionForm";
import { useLivePolling, useVpsAction } from "./use-action";
import { useVpsReadDependencies } from "./use-reads";

type ActionIntent = { action: Exclude<VpsActionName, "reinstall">; target: VpsTarget } | { action: "reinstall"; target: VpsTarget; imageId: string };
type FollowState = { follow: ActionFollow; settled: boolean };

// Labels, and what to check in the re-read row after an unknown outcome (the spec's OutcomeUnknown checks).
const ACTION_TEXT: Record<VpsActionName, { label: string; check: string }> = {
    cancel: { label: "Cancel at term end", check: "Cancellation shows Pending once it applied; if it shows Unknown, cancelling again is safe." },
    undo_cancel: { label: "Undo cancel", check: "Cancellation shows None once undone; if it shows Unknown, undoing again is safe." },
    reboot: { label: "Reboot", check: "a reboot is harmless to repeat." },
    rescue: { label: "Rescue", check: "the status reaches rescue once it applied; this row keeps checking." },
    reinstall: { label: "Reinstall", check: "the status reaches running with new host keys once it applied; this row keeps checking." },
};

/** Sends one lifecycle action through the writes port. */
function sendAction(writes: VpsManagerWrites, intent: ActionIntent, key: string): Promise<TermResult | VpsActionResult> {
    const { target } = intent;
    if (intent.action === "reinstall") return writes.reinstall({ ...target, imageId: intent.imageId }, key);
    if (intent.action === "cancel") return writes.cancelAtTermEnd(target, key);
    if (intent.action === "undo_cancel") return writes.undoCancel(target, key);
    if (intent.action === "reboot") return writes.reboot(target, key);
    return writes.rescue(target, key);
}

/** One inventory row's lifecycle actions: the open form, the action in flight (UI6) and the follow to its settled state (UI4). */
export function useVpsRowActions({ provider, row, hostsKnown, asOf, refreshInventory }: {
    provider: ProviderStatus;
    row: RegisteredVps;
    hostsKnown: boolean;
    // The inventory read's `asOf`; each poll re-reads host keys for a followed reinstall.
    asOf: string | null;
    refreshInventory: () => Promise<void>;
}) {
    const { vps } = row;
    const { manager, writes } = useVpsReadDependencies();
    const [open, setOpen] = useState<VpsActionName | null>(null);
    const [followState, setFollowState] = useState<FollowState | null>(null);
    const [baselineError, setBaselineError] = useState<string | null>(null);
    const [sent, setSent] = useState<VpsActionName>("reboot");
    const action = useVpsAction((intent: ActionIntent, key) => sendAction(writes, intent, key), refreshInventory);
    const following = followState !== null && !followState.settled;
    const hostKeys = useQuery({
        queryKey: ["vps-manager", "host-keys", provider.id, vps.id, asOf],
        queryFn: ({ signal }) => manager.getVpsHostKeys(provider.id, vps.id, signal),
        enabled: following && followState.follow.action === "reinstall" && vps.status === "running",
        retry: false,
    });
    const { expired } = useLivePolling(following, refreshInventory);

    // Latches a settled follow during render, so a later state change does not restart it.
    if (following && followSettled(followState.follow, vps, hostKeys.data ?? null)) setFollowState({ ...followState, settled: true });

    /** Reads the reinstall baseline when running (TRM5), sends the action, and follows it unless it was refused. */
    async function submit(intent: ActionIntent) {
        setBaselineError(null);
        let baseline: string[] | null = null;
        if (intent.action === "reinstall" && vps.status === "running") {
            try {
                baseline = fingerprints(await manager.getVpsHostKeys(provider.id, vps.id, new AbortController().signal));
            } catch (error) {
                setBaselineError(`The current host keys could not be read, so the reinstall cannot be followed: ${error instanceof Error ? error.message : "read failed"}. Try again.`);
                return;
            }
        }
        setSent(intent.action);
        const outcome = await action.run(intent);
        if (outcome.kind === "refused") return;
        const follow = followFor(intent.action, vps, baseline);
        setFollowState(follow && { follow, settled: false });
        setOpen(null);
    }

    return {
        offered: offeredVpsActions(provider.capabilities, vps),
        refusal: (name: VpsActionName) => destructiveActionRefusal(name, hostsKnown, row.controlPlaneHost),
        open, setOpen, submit, action, sent, followState, expired, baselineError, hostKeys: hostKeys.data ?? null,
    };
}

type RowActions = ReturnType<typeof useVpsRowActions>;

/** The row's action buttons, one per declared capability; pending while an action is in flight (UI6). */
export function VpsActionButtons({ actions }: { actions: RowActions }) {
    if (actions.offered.length === 0) return <span className="text-foreground-muted">—</span>;
    return (
        <div className="flex flex-wrap gap-1.5">
            {actions.offered.map((name) => (
                <button key={name} type="button" className={actionButtonClass} disabled={actions.action.pending}
                    aria-expanded={actions.open === name} onClick={() => actions.setOpen(actions.open === name ? null : name)}>
                    {ACTION_TEXT[name].label}
                </button>
            ))}
        </div>
    );
}

/** Whether the row has a form, an action in flight, an outcome or a follow to show under it. */
export function actionPanelVisible({ open, action, followState, baselineError }: RowActions): boolean {
    return open !== null || action.pending || action.outcome !== null || followState !== null || baselineError !== null;
}

/** The row's open confirm form, the last action's outcome and the follow's progress. */
export function VpsActionPanel({ provider, row, actions }: { provider: ProviderStatus; row: RegisteredVps; actions: RowActions }) {
    const { open, action, sent, followState, baselineError } = actions;
    return (
        <div className="grid gap-2 py-1">
            {open !== null && <ConfirmVpsAction key={open} name={open} provider={provider} row={row} actions={actions} />}
            {action.pending && <p role="status" className="text-xs text-foreground-muted">Sending and re-reading the vendor state…</p>}
            {baselineError && <p role="alert" className="text-xs text-red-200">{baselineError}</p>}
            <OutcomeNotice outcome={action.outcome} applied={appliedText} check={ACTION_TEXT[sent].check} />
            {followState && <FollowStatus state={followState} status={row.vps.status} expired={actions.expired} hostKeys={actions.hostKeys} />}
        </div>
    );
}

/** The confirm form for one action: typed VPS name for cancel and reinstall (TRM3), an image for reinstall (TRM5), refused for CP hosts (TRM2). */
function ConfirmVpsAction({ name, provider, row, actions }: { name: VpsActionName; provider: ProviderStatus; row: RegisteredVps; actions: RowActions }) {
    const id = useId();
    const [imageId, setImageId] = useState(provider.imageIds[0] ?? "");
    const typed = name === "cancel" || name === "reinstall";
    const noImage = name === "reinstall" && provider.imageIds.length === 0 ? "The VPS Manager allowlists no images for this provider." : null;
    return (
        <ActionForm
            label={`${ACTION_TEXT[name].label} ${row.vps.name}`}
            confirm={typed ? { prompt: `Type ${row.vps.name} to confirm`, matches: (text) => text === row.vps.name } : undefined}
            submitLabel={ACTION_TEXT[name].label}
            pending={actions.action.pending}
            blocked={actions.refusal(name) ?? noImage}
            onSubmit={(reason) => void actions.submit(actionIntent(name, { providerId: provider.id, vpsId: row.vps.id, reason }, imageId))}
            onCancel={() => actions.setOpen(null)}
        >
            {name === "reinstall" && (
                <label htmlFor={`${id}-image`} className="text-foreground-muted">Image (wipes the disk)
                    <select id={`${id}-image`} className="mt-1 min-h-9 w-full border border-white/15 bg-background px-2 text-xs text-foreground" value={imageId} onChange={(event) => setImageId(event.target.value)}>
                        {provider.imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
                    </select>
                </label>
            )}
        </ActionForm>
    );
}

/** The intent for an action on a target; only a reinstall carries its image. */
function actionIntent(action: VpsActionName, target: VpsTarget, imageId: string): ActionIntent {
    if (action === "reinstall") return { action, target, imageId };
    return { action, target };
}

/** Describes an applied action: a term change's result (TRM1), else when the vendor accepted it. */
function appliedText(result: TermResult | VpsActionResult) {
    if (!("changed" in result)) return <>Accepted by the vendor at <LocalDateTime value={result.acceptedAt} />.</>;
    const change = result.changed === null ? "The vendor cannot tell whether anything changed" : result.changed ? "Applied" : "Already in place; nothing changed";
    return <>{change}. Term ends: <LocalDateTime value={result.termEndsAt} empty="unknown" />.</>;
}

/** A followed action's progress (UI4): checking, finished (a reinstall with its new host keys), or given up after 30 minutes. */
function FollowStatus({ state, status, expired, hostKeys }: { state: FollowState; status: string; expired: boolean; hostKeys: RowActions["hostKeys"] }) {
    if (state.settled) {
        if (state.follow.action !== "reinstall" || hostKeys === null) return <p role="status" className="text-xs text-emerald-300">Finished: the VPS is {status}.</p>;
        return <p role="status" className="text-xs text-emerald-300">Reinstalled. New host keys (unverified, first use): <span className="font-mono">{fingerprints(hostKeys).join(", ")}</span></p>;
    }
    if (expired) return <p role="alert" className="text-xs text-amber-300">Stopped checking after 30 minutes; the last state read is {status}.</p>;
    return <p role="status" className="text-xs text-foreground-muted">In progress: the VPS is {status}; re-reading every 30 s.</p>;
}
