import { MyServersApiError } from "./my-servers";
import type { Translator } from "@/app/lib/localization/types";
import { isWarSailsFailureCode, warSailsFailureMessage } from "./war-sails";

// Only known admission refusals can settle a retained request. Transport errors, authorization
// before replay lookup, conflicts with an older UUID, and errors naming accepted jobs cannot.
const REFUSAL_CODES = new Set([
    "server_suspended", "safe_stop_required", "operation_unavailable",
    "save_not_found", "save_still_loaded", "confirmation_mismatch", "active_save_delete_forbidden",
    "packaged_save_delete_forbidden", "backup_not_found", "backup_expired", "backup_unavailable",
    "backup_build_mismatch", "no_update_available", "validated_build_unavailable", "nightly_unavailable",
    "release_compatibility_unknown", "release_compatibility_unsafe", "game_version_held", "settings_unchanged",
    "first_start_required", "impersonation_read_only", "battle_size_runner_unsupported",
    "war_sails_save_mismatch", "war_sails_unsupported", "mods_unsupported_by_build",
    "configuration_option_unavailable", "configuration_agent_unsupported",
]);

/** Returns safe owner copy only for a parsed, definitive refusal; null preserves existing recovery. */
export function ownerRefusalMessage(error: unknown, t: Translator["t"]): string | null {
    if (!(error instanceof MyServersApiError) || !error.parsedEnvelope || error.retryable
        || error.operationId !== undefined || !REFUSAL_CODES.has(error.code)) return null;
    if (isWarSailsFailureCode(error.code)) return warSailsFailureMessage(error.code, t);
    if (error.code === "game_version_held") {
        // ControlPlane's gameVersionMessage only includes known versions, as text in the v1 envelope.
        const required = /^The Bannerlord (\d+\.\d+\.\d+) update /u.exec(error.message)?.[1];
        const current = / Your server stays on (\d+\.\d+\.\d+)\.$/u.exec(error.message)?.[1];
        const reason = required ? t("action.refusal.gameVersionRequired", { required }) : t("action.refusal.gameVersionHeld");
        const result = current ? t("action.refusal.gameVersionKept", { current }) : t("action.refusal.serverUnchanged");
        return `${reason} ${result}`;
    }
    return error.code === "server_suspended" ? t("action.refusal.serverSuspended") : error.message;
}
