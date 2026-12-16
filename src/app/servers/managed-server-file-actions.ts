"use server";

import { ownerMaintenanceMessage } from "@/app/lib/hosting/owner-maintenance";
import { getTranslations } from "@/app/lib/localization/server";
import { ownerRefusalMessage } from "@/app/lib/hosting/owner-refusal";

import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import { getMyServerFiles, getMyServerFileResult, submitMyServerFile, downloadMyServerSave } from "@/app/lib/hosting/server-files";
import { MyServersApiError } from "@/app/lib/hosting/my-servers";
import { MAXIMUM_WEB_CONFIG_BYTES, parseOwnerFileMutation, requireUuid, saveImportSizeIssue, SAVE_IMPORT_SIZE_MESSAGES, SaveImportSizeError } from "../../../supabase/functions/_shared/server-file-contract";
import { omitUnchangedImportDefault, readConfigurationFile } from "../../../supabase/functions/_shared/configuration-file-import";
import { revalidatePath } from "next/cache";

// Binds the existing operation to the authenticated page account.
async function currentToken(expectedUserId: string) {
    const supabase = await getSupabaseServerClient();
    const [{ data: { user } }, { data: { session } }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
    if (!user || user.id !== expectedUserId || !session) throw new Error("Authentication changed");
    return session.access_token;
}

// Localizes existing action-specific failure codes without exposing internal errors.
async function failure(error: unknown, notSubmitted = false, isSaveImport = false) {
    const { t } = await getTranslations("managed-server");
    const code = error instanceof MyServersApiError ? error.code : "unconfirmed";
    let sizeIssue = error instanceof SaveImportSizeError ? error.issue : undefined;
    if (isSaveImport && code === "payload_too_large" && error instanceof MyServersApiError
        && error.status === 413 && error.parsedEnvelope && !error.retryable && error.operationId === undefined) {
        sizeIssue = error.message === SAVE_IMPORT_SIZE_MESSAGES.companion ? "companion" : "combined";
    }
    if (sizeIssue) {
        return { ok: false as const, sizeRejected: true as const, notSubmitted, rejected: !notSubmitted, stale: false,
            message: t(sizeIssue === "companion" ? "transfers.saveImportCompanionTooLarge" : "transfers.saveImportCombinedTooLarge") };
    }
    if (error instanceof MyServersApiError && error.parsedEnvelope && error.retryable
        && error.operationId === undefined && (error.retryAfter && (code === "rate_limited" || code === "busy")
            || isSaveImport && error.status === 503 && code === "busy")) {
        return { ok: false as const, busy: true as const, notSubmitted, rejected: true, stale: false,
            message: t(code === "rate_limited" ? "action.file.rateLimited" : "action.file.busy") };
    }
    const messages: Record<string, string> = {
        server_updating: t("action.serverUpdating"),
        stale_interaction: t("action.file.theServerChangedRefreshBeforeStartingANewTransfer"),
        safe_stop_required: t("action.file.stopTheServerBeforeAddingAnImportedCampaignExportDoes"),
        server_not_found: t("action.file.thisServerIsUnavailableOrYourAccessChanged"),
        invalid_request: t("action.file.theFileWasRejectedCheckTheFormatAndTryAgain"),
        request_conflict: t("action.file.thisRequestConflictsWithAnotherOperationCheckItsStatusBefore"),
        export_not_ready: t("action.file.theSaveExportIsStillBeingPrepared"),
        export_unavailable: t("action.file.theExportIsUnavailableCheckItsStatusAndTryAgain"),
    };
    const refusal = !notSubmitted && !Object.hasOwn(messages, code) ? ownerRefusalMessage(error, t) : null;
    if (refusal !== null) return { ok: false as const, notSubmitted: false, rejected: true, stale: false, message: refusal };
    return { ok: false as const, notSubmitted,
        rejected: !notSubmitted && ["stale_interaction", "safe_stop_required", "operation_unavailable"].includes(code),
        stale: !notSubmitted && code === "stale_interaction",
        message: await ownerMaintenanceMessage(error) ?? (notSubmitted ? t("action.file.theTransferWasNotSentCheckYourFilesAndCampaign")
            : messages[code] ?? t("action.file.theTransferOutcomeCouldNotBeConfirmedCheckItsStatus")) };
}

// Authenticates and validates transfers while preserving original file bytes.
export async function submitManagedServerFile(form: FormData, expectedUserId: string) {
    let submissionStarted = false;
    const action = form.get("action");
    try {
        const token = await currentToken(expectedUserId);
        const requestId = form.get("requestId");
        requireUuid(requestId);
        const common = { serverId: form.get("serverId"), expectedUpdatedAt: form.get("expectedUpdatedAt"), action };
        let input: unknown = common;
        if (common.action === "import-config") {
            const file = form.get("config");
            if (!(file instanceof File) || file.size < 1 || file.size > MAXIMUM_WEB_CONFIG_BYTES) throw new Error("Invalid config file");
            const part = form.get("configPart") ?? "combined";
            if (part !== "server" && part !== "mod" && part !== "combined") throw new Error("Invalid configuration selection");
            // The current settings are read only when the import has to be compared with them.
            const imported = await omitUnchangedImportDefault(readConfigurationFile(await file.text(), part, undefined, "read").input, async () => {
                const serverId = common.serverId;
                requireUuid(serverId);
                return (await getMyServerFiles(token, serverId)).managedConfig;
            });
            input = { ...common, ...imported };
        } else if (common.action === "import-save") {
            const files = form.getAll("files");
            if (![1, 2].includes(files.length) || !files.every((file) => file instanceof File)) throw new Error("Invalid save files");
            const sizeIssue = saveImportSizeIssue(files);
            if (sizeIssue) throw new SaveImportSizeError(sizeIssue);
            input = { ...common, displayName: form.get("displayName"), files: await Promise.all(files.map(async (file) => {
                const bytes = Buffer.from(await file.arrayBuffer());
                try { return { basename: file.name, base64: bytes.toString("base64") }; } finally { bytes.fill(0); }
            })) };
        } else if (common.action === "export-save") input = { ...common, saveId: form.get("saveId") };
        const mutation = parseOwnerFileMutation(input);
        submissionStarted = true;
        const result = await submitMyServerFile(token, requestId, mutation);
        revalidatePath(`/servers/${String(common.serverId)}`);
        return { ok: true as const, result };
    } catch (error) { return await failure(error, !submissionStarted, action === "import-save"); }
}

// Reads the retained transfer under the existing authentication guard.
export async function checkManagedServerFile(serverId: string, requestId: string, expectedUserId: string) {
    try {
        requireUuid(serverId); requireUuid(requestId);
        return { ok: true as const, result: await getMyServerFileResult(await currentToken(expectedUserId), serverId, requestId) };
    } catch (error) { return await failure(error); }
}

// Reads current transfer status so a stale page can retry a non-destructive export with fresh state.
export async function readManagedServerFileStatus(serverId: string, expectedUserId: string) {
    try {
        requireUuid(serverId);
        return { ok: true as const, status: await getMyServerFiles(await currentToken(expectedUserId), serverId) };
    } catch (error) { return await failure(error); }
}

// Exports original configuration through the existing authorized operation.
export async function exportManagedServerConfig(serverId: string, expectedUserId: string) {
    try {
        requireUuid(serverId);
        const files = await getMyServerFiles(await currentToken(expectedUserId), serverId);
        return { ok: true as const, managedConfig: files.managedConfig };
    } catch (error) { return await failure(error); }
}

// Fetches the original save download under the existing authentication guard.
export async function downloadManagedServerSave(serverId: string, requestId: string, expectedUserId: string) {
    try {
        requireUuid(serverId); requireUuid(requestId);
        return { ok: true as const, download: await downloadMyServerSave(await currentToken(expectedUserId), serverId, requestId) };
    } catch (error) { return await failure(error); }
}
