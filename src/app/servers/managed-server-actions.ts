"use server";

import { ownerMaintenanceMessage } from "@/app/lib/hosting/owner-maintenance";
import { getTranslations } from "@/app/lib/localization/server";
import { ownerRefusalMessage } from "@/app/lib/hosting/owner-refusal";
import type { Translator } from "@/app/lib/localization/types";
import { modLoadFailureMessage } from "@/app/components/servers/server-mods-messages";
import { isWarSailsFailureCode, warSailsFailureMessage } from "@/app/lib/hosting/war-sails";

import {
    getMyServerBackupStatus,
    cancelMyServerStart,
    MyServersApiError,
    requestMyServerOperation,
    requestMyServerUpdate,
    requestMyServerPassword,
    requestServerAccess,
    type MyServerOperation,
} from "@/app/lib/hosting/my-servers";
import { getMyServerDeletionStatus, getMyServerPassword, getMyServerResources, getMyServerStartStatus, getMyServerSummary } from "@/app/lib/hosting/my-servers-server";
import { serverResourceUsage, type ServerResourceUsage } from "@/app/lib/hosting/server-resource-usage";
import { hasImpersonationSelection } from "@/app/lib/auth/impersonation-selection";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { parseServerAccessInput, REQUEST_ID } from "../../../supabase/functions/_shared/server-visibility-contract";
import { parseStartCancellationInput, type StartCancellationInput } from "../../../supabase/functions/_shared/server-start-queue-contract";

const SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const OPERATIONS = new Set<MyServerOperation>(["start", "stop", "restart-game"]);

/** `checkStatus` asks the page to follow server status; `refresh` asks it to reload status once. */
export type ManagedServerActionResult = { ok: boolean; message: string; operationId?: string; updateJobId?: string; checkStatus?: boolean; refresh?: boolean };

// Authenticates and submits lifecycle operations with localized result presentation.
export async function operateManagedServer(input: unknown): Promise<ManagedServerActionResult> {
    const { t } = await getTranslations("managed-server");
    const parsed = parseOperation(input);
    if (parsed === null) return { ok: false, message: t("action.actions.theServerOperationIsInvalid") };

    let accessToken: string | null = null;
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: userData }, { data: sessionData }] = await Promise.all([
            supabase.auth.getUser(),
            supabase.auth.getSession(),
        ]);
        if (userData.user === null) {
            return { ok: false, message: t("action.actions.pleaseSignInAgainBeforeControllingThisServer") };
        }
        accessToken = sessionData.session?.access_token ?? null;
    } catch {
        return { ok: false, message: t("action.actions.yourAuthenticatedServerSessionIsUnavailable") };
    }
    if (accessToken === null) {
        return { ok: false, message: t("action.actions.pleaseSignInAgainBeforeControllingThisServer") };
    }

    try {
        if (parsed.action === "update-now") {
            let expectedUpdatedAt = parsed.expectedUpdatedAt;
            if (parsed.expectedReleaseChannel !== undefined) {
                let current;
                try { current = await getMyServerSummary(accessToken, parsed.serverId, undefined, { includeRuntimeInsight: false }); }
                catch (error) {
                    return { ok: false, refresh: true, message: await ownerMaintenanceMessage(error) ?? t("action.actions.serverStatusCouldNotBeConfirmedUpdateNotSent") };
                }
                if (current.releaseChannel !== parsed.expectedReleaseChannel) {
                    return { ok: false, refresh: true, message: t("action.actions.yourServerSStatusChangedSoWeRefreshedItPress", { action: t("controls.updateNow") }) };
                }
                expectedUpdatedAt = current.updatedAt;
            }
            const update = await requestMyServerUpdate(accessToken, {
                serverId: parsed.serverId,
                expectedUpdatedAt,
            }, crypto.randomUUID());
            revalidatePath("/servers");
            return { ok: true, updateJobId: update.jobId, message: update.outcome === "existing"
                ? t("action.actions.anUpdateIsAlreadyQueuedForThisServer")
                : t("action.actions.updateQueuedABackupWillBeTakenBeforeTheSelected") };
        } else {
            await requestMyServerOperation(accessToken, parsed);
        }
        revalidatePath("/servers");
        if (parsed.action === "start") return { ok: true, message: t("action.actions.serverStartedAndGameReadinessConfirmed") };
        if (parsed.action === "stop") return { ok: true, checkStatus: true, message: t("controls.checkingWhetherYourServerHasStopped") };
        return { ok: true, message: t("controls.restartingPlayersCanRejoinOnceTheCampaignFinishesLoadingUsually") };
    } catch (error) {
        revalidatePath("/servers");
        const code = error instanceof MyServersApiError ? error.code : "operation_failed";
        if (code === "server_updating") return { ok: false, message: t("action.serverUpdating") };
        if (code === "server_not_found") {
            return { ok: false, message: t("action.actions.thisServerIsUnavailableOrYourAccessWasRemoved") };
        }
        if (code === "container_command_failed" && error instanceof MyServersApiError) {
            return { ok: false, message: error.message };
        }
        // A diagnosed mod-load failure or an open crash breaker is terminal for this Start; retrying would not help.
        if ((parsed.action === "start" || parsed.action === "restart-game") && code === "mods_unsupported_by_build"
            && error instanceof MyServersApiError && error.parsedEnvelope && !error.retryable && error.operationId !== undefined) {
            return { ok: false, refresh: true, message: error.message };
        }
        if (parsed.action === "start" && code === "mod_load_failed" && error instanceof MyServersApiError) {
            return { ok: false, message: await startModLoadFailureMessage(accessToken, parsed.serverId, error, t) };
        }
        // The campaign's War Sails mode cannot run as launched; the owner must pick another campaign or update to a build that ships War Sails, not retry.
        if ((parsed.action === "start" || parsed.action === "restart-game") && isWarSailsFailureCode(code)) {
            return { ok: false, refresh: true, message: warSailsFailureMessage(code, t) };
        }
        if (parsed.action === "start" && code === "crash_loop_cooldown" && error instanceof MyServersApiError) {
            return { ok: false, refresh: true, message: error.message };
        }
        if (parsed.action === "start" && code === "game_crashed_during_load" && error instanceof MyServersApiError) {
            return { ok: false, refresh: true, message: error.message };
        }
        if (parsed.action === "start" && code === "operation_timeout"
            && error instanceof MyServersApiError && error.operationId !== undefined) {
            return { ok: true, operationId: error.operationId, message: t("action.actions.startAcceptedFollowingYourServerSProgress") };
        }
        if (parsed.action === "stop" || parsed.action === "restart-game") {
            if (code === "queue_timeout") return { ok: false, refresh: true, message: t("controls.queuedRequestExpired") };
            if (code === "operation_queued" && error instanceof MyServersApiError && error.operationId !== undefined) {
                return { ok: true, operationId: error.operationId, checkStatus: parsed.action === "stop",
                    message: t(parsed.action === "stop" ? "controls.stopQueued" : "controls.restartQueued") };
            }
        }
        // The control plane refused because the game is writing a save; nothing changed, so the owner can simply retry.
        if (code === "save_in_progress" && (parsed.action === "stop" || parsed.action === "restart-game")) {
            return { ok: false, message: t("action.actions.theGameIsSavingRightNowWaitThenTryActionAgain", {
                action: t(parsed.action === "stop" ? "controls.stop" : "controls.restart"),
            }) };
        }
        if (code === "operation_in_progress") {
            return { ok: false, refresh: true, message: t("action.backup.anotherServerOperationIsActiveWaitForItsStatusTo") };
        }
        if (parsed.action === "update-now") {
            if (code === "stale_interaction") {
                return { ok: false, refresh: true, message: t("action.actions.yourServerSStatusChangedSoWeRefreshedItPress", { action: t("controls.updateNow") }) };
            }
            if (code === "no_update_available") {
                return { ok: false, message: t("action.actions.thisServerAlreadyHasItsSelectedRelease") };
            }
            if (code === "validated_build_unavailable") {
                return { ok: false, message: t("action.actions.noValidatedReleaseIsCurrentlyAvailableForThisServer") };
            }
        }
        const refusal = ownerRefusalMessage(error, t);
        if (refusal !== null) return { ok: false, message: refusal };
        const maintenance = await ownerMaintenanceMessage(error);
        if (maintenance !== undefined) return { ok: false, checkStatus: true, message: maintenance };
        if (parsed.action === "stop") return { ok: false, checkStatus: true, message: t("controls.checkingWhetherYourServerHasStopped") };
        return { ok: false, checkStatus: true, message: t("controls.weCouldnTConfirmThatYourOperationRequestWentThrough", { operation: operationLabel(parsed.action, t) }) };
    }
}

/**
 * Names the mod a failed Start could not load, from its recorded diagnosis when the Start status still has it;
 * otherwise uses the control plane's own owner copy from the refusal.
 */
async function startModLoadFailureMessage(accessToken: string, serverId: string, error: MyServersApiError, t: Translator["t"]) {
    if (error.operationId === undefined) return error.message;
    const status = await getMyServerStartStatus(accessToken, serverId, error.operationId).catch(() => null);
    return status?.modLoadFailure ? modLoadFailureMessage(status.modLoadFailure, t) : error.message;
}

// Validates the existing lifecycle request without changing accepted inputs.
function parseOperation(value: unknown): {
    serverId: string;
    action: MyServerOperation;
} | {
    serverId: string;
    action: "update-now";
    expectedUpdatedAt: string;
    expectedReleaseChannel?: "stable" | "nightly";
} | null {
    if (!isRecord(value) || typeof value.action !== "string") return null;
    if (typeof value.serverId !== "string" || !SERVER_ID.test(value.serverId)) return null;
    if (value.action === "update-now") {
        if (!hasExactKeys(value, ["action", "expectedUpdatedAt", "serverId"])
            && !hasExactKeys(value, ["action", "expectedReleaseChannel", "expectedUpdatedAt", "serverId"])) return null;
        if ("expectedReleaseChannel" in value && value.expectedReleaseChannel !== "stable" && value.expectedReleaseChannel !== "nightly") return null;
        if (typeof value.expectedUpdatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.expectedUpdatedAt)) return null;
        return { serverId: value.serverId, action: value.action, expectedUpdatedAt: value.expectedUpdatedAt,
            ...("expectedReleaseChannel" in value ? { expectedReleaseChannel: value.expectedReleaseChannel as "stable" | "nightly" } : {}) };
    }
    if (!hasExactKeys(value, ["action", "serverId"])) return null;
    if (typeof value.action !== "string" || !OPERATIONS.has(value.action as MyServerOperation)) return null;
    return {
        serverId: value.serverId,
        action: value.action as MyServerOperation,
    };
}

// Resolves the localized label for an unchanged operation code.
function operationLabel(action: MyServerOperation | "update-now", t: (key: string) => string) {
    switch (action) {
        case "start": return t("operation.start");
        case "stop": return t("operation.stop");
        case "restart-game": return t("operation.restart");
        case "update-now": return t("controls.updateNow");
    }
}

// Checks the existing request shape without changing its accepted keys.
function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]) {
    const keys = Object.keys(value).sort();
    return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

// Recognizes plain request objects for existing validation.
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Submit one confirmed change at exactly the revision the owner saw. Never retry at a newer revision. */
export async function setManagedServerAccess(input: unknown, requestId: string) {
    const { t } = await getTranslations("managed-server");
    let parsed;
    try {
        if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) throw new Error("Invalid request ID");
        parsed = parseServerAccessInput(input);
    } catch {
        return { ok: false, rejected: true, message: t("action.actions.theServerOperationIsInvalid") } as const;
    }
    try {
        if (await hasImpersonationSelection()) return { ok: false, rejected: true, message: t("access.ownerOnly") } as const;
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session || session.user.id !== user.id) {
            return { ok: false, rejected: false, message: t("action.actions.yourServerAccessCouldNotBeConfirmedSignInAgain") } as const;
        }
        const result = await requestServerAccess(session.access_token, parsed, requestId);
        revalidatePath(`/servers/${parsed.serverId}`);
        revalidatePath("/servers");
        // A prior restart may still be outstanding. On replay it may already have completed.
        const restartPending = result.restartPending ?? result.restartQueued;
        // The refreshed summary owns the displayed configuration. A replay only acknowledges the old request.
        return { ok: true, generatedPassword: result.generatedPassword, updatedAt: result.updatedAt, restartPending,
            message: restartPending ? "" : t("access.saved"), warnRestart: restartPending && result.restartQueued } as const;
    } catch (error) {
        const stale = error instanceof MyServersApiError && ["request_conflict", "stale_interaction"].includes(error.code);
        const refusal = ownerRefusalMessage(error, t);
        return { ok: false, rejected: stale || refusal !== null, message: refusal ?? await ownerMaintenanceMessage(error)
            ?? t(stale ? "server-visibility.theServerChangedRefreshAndTryAgain" : "access.unconfirmed") } as const;
    }
}

/** Recheck the signed-in account on each click. Never forward upstream diagnostics to the client. */
export async function viewManagedServerPassword(serverId: string) {
    try {
        if (typeof serverId !== "string" || !SERVER_ID.test(serverId) || await hasImpersonationSelection()) return null;
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session || session.user.id !== user.id) return null;
        return await getMyServerPassword(session.access_token, serverId);
    } catch { return null; }
}

// Authenticates password changes and localizes the existing result.
export async function setManagedServerPassword(input: { serverId: string; expectedUpdatedAt: string; password: string }): Promise<ManagedServerActionResult> {
    const { t } = await getTranslations("managed-server");
    if (!input || !SERVER_ID.test(input.serverId) || typeof input.password !== "string" || input.password.length < 1 || input.password.length > 128 || typeof input.expectedUpdatedAt !== "string") return { ok: false, message: t("action.actions.enterAPasswordOf1128Characters") };
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session) return { ok: false, message: t("action.actions.signInAgainToChangeThePassword") };
        const result = await requestMyServerPassword(session.access_token, input, crypto.randomUUID());
        revalidatePath(`/servers/${input.serverId}`);
        return { ok: true, message: result.restartQueued ? t("action.actions.passwordChangedARestartIsQueuedWithAPlayerWarning") : t("action.actions.passwordChangedUseItWhenJoiningYourServer") };
    } catch (error) {
        const refusal = ownerRefusalMessage(error, t);
        if (refusal !== null) return { ok: false, message: refusal };
        return { ok: false, checkStatus: true, message: await ownerMaintenanceMessage(error) ?? t("controls.weCouldnTConfirmThePasswordChangeSoWeRefreshed") };
    }
}

/** Reauthenticates cancellation; the control plane rechecks ownership and the unstarted job. */
export async function cancelManagedServerStart(input: StartCancellationInput): Promise<ManagedServerActionResult> {
    const { t } = await getTranslations("managed-server");
    let parsed: StartCancellationInput;
    try { parsed = parseStartCancellationInput(input); }
    catch { return { ok: false, message: t("action.actions.theStartReferenceIsInvalid") }; }
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session) return { ok: false, message: t("action.actions.signInAgainToFollowServerProgress") };
        await cancelMyServerStart(session.access_token, parsed, crypto.randomUUID());
        revalidatePath(`/servers/${parsed.serverId}`);
        revalidatePath("/servers");
        return { ok: true, message: t("controls.startCancelled") };
    } catch (error) {
        return { ok: false, refresh: true, message: await ownerMaintenanceMessage(error) ?? t("controls.startCancellationUnconfirmed") };
    }
}

/** Reauthenticates each progress read; the control plane checks current server access. */
export async function readManagedServerStartStatus(serverId: string, jobId: string) {
    const { t } = await getTranslations("managed-server");
    if (typeof serverId !== "string" || typeof jobId !== "string" || !SERVER_ID.test(serverId) || !SERVER_ID.test(jobId)) {
        return { ok: false as const, retryable: false, message: t("action.actions.theStartReferenceIsInvalid") };
    }
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session) return { ok: false as const, retryable: false, message: t("action.actions.signInAgainToFollowServerProgress") };
        return { ok: true as const, status: await getMyServerStartStatus(session.access_token, serverId, jobId) };
    } catch (error) {
        if (error instanceof MyServersApiError && ["forbidden", "server_not_found", "unauthenticated"].includes(error.code)) {
            return { ok: false as const, retryable: false, message: t("action.actions.yourServerAccessCouldNotBeConfirmedSignInAgain") };
        }
        return { ok: false as const, retryable: true, message: await ownerMaintenanceMessage(error) ?? t("action.actions.reconnectingToServerProgressYourStartRequestIsStillBeing") };
    }
}

/**
 * Reauthenticates each usage read and returns only percentages: the server's CPU and memory allocation stays
 * on this side. Failures are quiet because the meters simply hide until the next read.
 */
export async function readManagedServerResources(serverId: string): Promise<{ ok: true; usage: ServerResourceUsage | null } | { ok: false }> {
    if (typeof serverId !== "string" || !SERVER_ID.test(serverId)) return { ok: false };
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session) return { ok: false };
        const resources = await getMyServerResources(session.access_token, serverId);
        return { ok: true, usage: resources === null ? null : serverResourceUsage(resources) };
    } catch {
        return { ok: false };
    }
}

/**
 * Reads only the compact status that lifecycle, backup, and deletion polling watch. Polling re-renders the
 * page only when this fingerprint changes, keeping repeated checks far cheaper than full renders.
 */
export async function readManagedServerStatusFingerprint(serverId: string): Promise<{ ok: true; fingerprint: string } | { ok: false; retryable?: boolean }> {
    if (typeof serverId !== "string" || !SERVER_ID.test(serverId)) return { ok: false };
    try {
        const supabase = await getSupabaseServerClient();
        const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
        if (!user || !session) return { ok: false };
        const [status, deletion, summary] = await Promise.all([
            getMyServerBackupStatus(session.access_token, serverId),
            getMyServerDeletionStatus(session.access_token, serverId).catch(() => null),
            getMyServerSummary(session.access_token, serverId, undefined, { includeRuntimeInsight: true }),
        ]);
        const job = status.job;
        const deletionJob = deletion?.job;
        return { ok: true, fingerprint: JSON.stringify([
            status.updatedAt, status.operationState, status.observedGameState,
            job?.jobId ?? null, job?.state ?? null, job?.progress ?? null,
            deletion?.updatedAt ?? null, deletion?.operationState ?? null,
            deletionJob?.jobId ?? null, deletionJob?.state ?? null, deletionJob?.progress ?? null,
            summary.runtimeInsightWarning ? "runtime-insight-unavailable" : null,
            summary.runtimeInsight?.desiredState ?? null, summary.runtimeInsight?.allowedActions ?? null,
        ]) };
    } catch {
        return { ok: false, retryable: true };
    }
}
