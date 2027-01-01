"use server";

import { ownerMaintenanceMessage } from "@/app/lib/hosting/owner-maintenance";
import { getTranslations } from "@/app/lib/localization/server";
import { MyServersApiError, requestServerOnboarding } from "@/app/lib/hosting/my-servers";
import { getServerOnboarding } from "@/app/lib/hosting/my-servers-server";
import { hasImpersonationSelection } from "@/app/lib/auth/impersonation-selection";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import { parseOnboardingIntent, type OnboardingResult } from "../../../supabase/functions/_shared/server-onboarding-contract";
import { revalidatePath } from "next/cache";

export type OnboardingActionResult =
    | { ok: true; result: OnboardingResult }
    | { ok: false; message: string; retrySameRequest: boolean; editAccess?: true };

/** Authenticates and submits the retained exact request, localizing only outcome guidance. */
export async function submitServerOnboarding(input: unknown, expectedPageUserId: unknown): Promise<OnboardingActionResult> {
    const { t } = await getTranslations("servers");
    let intent;
    try { intent = parseOnboardingIntent(input); } catch {
        return uncertain(t("action.invalid"));
    }
    let accessToken: string | null;
    try {
        if (intent.action === "create-server" && intent.access === "public" && await hasImpersonationSelection()) {
            return { ok: false, retrySameRequest: false, editAccess: true, message: t("action.publicUnavailable") };
        }
        const supabase = await getSupabaseServerClient();
        const { data: { session } } = await supabase.auth.getSession();
        accessToken = session?.access_token ?? null;
        if (!accessToken) return uncertain(t("action.signIn"));
        const { data: { user } } = await supabase.auth.getUser(accessToken);
        // Only narrows dispatch. The current verified JWT and backend account binding
        // remain the sole source of authority, not this page-supplied account ID.
        if (!user || typeof expectedPageUserId !== "string" || expectedPageUserId !== user.id) {
            return uncertain(t("action.accountMismatch"));
        }
    } catch {
        return uncertain(t("action.sessionUnavailable"));
    }
    try {
        // Older Edge and ControlPlane versions already default to Private.
        if (intent.action === "create-server" && intent.access === "private") delete intent.access;
        const result = await requestServerOnboarding(accessToken, intent);
        revalidatePath("/servers");
        return { ok: true, result };
    } catch (error) {
        const code = error instanceof MyServersApiError ? error.code : "operation_failed";
        // A closed older schema refuses the Public field before creation. Keep uncertain deliveries for exact replay.
        if (intent.action === "create-server" && intent.access === "public" && error instanceof MyServersApiError
            && error.parsedEnvelope && !error.retryable && !error.operationId
            && ["invalid_request", "unsupported_operation", "impersonation_read_only"].includes(code)) {
            return { ok: false, retrySameRequest: false, editAccess: true, message: t("action.publicUnavailable") };
        }
        if (code === "verified_email_required") {
            return { ok: false, retrySameRequest: false, message: t("action.verifiedEmailRequired") };
        }
        // These workflow errors occur only AFTER exact receipt lookup. Auth failures,
        // request_conflict and rate_limited do not establish a previous attempt's outcome.
        if (code === "validated_build_unavailable") {
            revalidatePath("/servers");
            const message = intent.action !== "create-server" ? "action.releaseUnavailable"
                : intent.releaseChannel === "nightly" ? "action.nightlyUnavailable" : "action.publicReleaseUnavailable";
            return { ok: false, retrySameRequest: false, message: t(message) };
        }
        if (["capacity_unavailable", "capacity_available", "quota_exhausted", "provider_cannot_assign",
            "required_approval_missing", "pilot_only", "provisioning_paused"].includes(code)) {
            revalidatePath("/servers");
            return { ok: false, retrySameRequest: false, message: t("action.noChange") };
        }
        // The control plane rejects a key outside its stored catalog before writing anything.
        if (code === "invalid_region") {
            revalidatePath("/servers");
            return { ok: false, retrySameRequest: false, message: t("action.regionNotOffered") };
        }
        return uncertain(await ownerMaintenanceMessage(error) ?? t("action.unconfirmed"));
    }
}

/** Takes the receipt's availability snapshot through an independently authenticated, uncached read. */
export async function readRegionRequestAvailability(expectedPageUserId: unknown) {
    if (typeof expectedPageUserId !== "string") return null;
    try {
        const supabase = await getSupabaseServerClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return null;
        const { data: { user }, error } = await supabase.auth.getUser(session.access_token);
        if (error || user?.id !== expectedPageUserId) return null;
        return await getServerOnboarding(session.access_token);
    } catch {
        return null;
    }
}
/** Retains ambiguous requests for safe exact replay. */
function uncertain(message: string): OnboardingActionResult { return { ok: false, retrySameRequest: true, message }; }
