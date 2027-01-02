"use client";

import { useTranslations } from "@/app/lib/localization/client";

import { useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { downloadMyServerLog } from "@/app/lib/hosting/server-files";
import { getSupabaseBrowserClient } from "@/app/lib/supabase/client";

/** How long the empty-log notice stays beside the button. */
const NOTICE_MILLISECONDS = 10_000;

// Presents authenticated log downloads with detailed localized diagnostics.
export function DownloadServerLogButton({ serverId, userId, className }: { serverId?: string; userId?: string; className: string }) {
    const { t, locale } = useTranslations("managed-server");
    const [pending, setPending] = useState<"latest" | "startup" | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    // Downloads original log bytes after the existing account check; an empty log is reported instead of saved.
    async function download(source: "latest" | "startup") {
        if (!serverId || !userId || pending) return;
        setPending(source);
        const startup = source === "startup";
        setError("");
        setNotice("");
        try {
            const { data: { session } } = await getSupabaseBrowserClient(t("log.authentication")).auth.getSession();
            if (!session || session.user.id !== userId) throw new Error(t("downloadServerLogButton.authenticationChangedRefreshThePageAndTryAgain"));
            const result = await downloadMyServerLog(session.access_token, serverId, {
                notFound: t(startup ? "log.noStartup" : "log.notFound"),
                starting: t("log.starting"), unsupported: t("log.unsupported"), tooLarge: t("log.tooLarge"), unavailable: t("log.unavailable"),
                incomplete: t("log.incomplete"), invalid: t("log.invalid"),
                endpoint: { notConfigured: t("log.notConfigured"), invalidUrl: t("log.invalidUrl"), invalidKey: t("log.invalidKey") },
            }, startup);
            if (result.blob.size === 0) {
                setNotice(t("downloadServerLogButton.theServerSLogFileIsEmptyRightNowIt"));
                window.setTimeout(() => setNotice(""), NOTICE_MILLISECONDS);
                return;
            }
            const url = URL.createObjectURL(result.blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = result.filename;
            link.click();
            const time = result.launchAt ?? result.modifiedAt;
            if (time) {
                const key = result.launchAt ? (startup ? "log.failedLaunch" : "log.launch") : (startup ? "log.failedCapture" : "log.saved");
                setNotice(t(key, { time: new Date(time).toLocaleString(locale) }));
            }
            window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        } catch (error) {
            setError(error instanceof Error ? error.message : t("downloadServerLogButton.theLogCouldNotBeDownloadedTryAgain"));
        } finally { setPending(null); }
    }

    return <span className="inline-flex max-w-full flex-wrap gap-2 sm:justify-end">
        {(["latest", "startup"] as const).map(source => (
            <button key={source} type="button" disabled={!serverId || !userId || !!pending} onClick={() => download(source)}
                title={t(source === "startup" ? "log.startup" : "downloadServerLogButton.downloadTheLatestLogFileFromTheServerSLogs")}
                className={className}>
                {pending === source ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                {pending === source ? t("downloadServerLogButton.downloading") : t(source === "startup" ? "log.startup" : "downloadServerLogButton.downloadLogs")}
            </button>
        ))}
        {error && <span role="alert" className="basis-full text-sm text-red-300">{error}</span>}
        {notice && <span role="status" className="basis-full text-sm text-foreground-muted">{notice}</span>}
    </span>;
}
