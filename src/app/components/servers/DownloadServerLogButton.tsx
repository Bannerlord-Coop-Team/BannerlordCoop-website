"use client";

import { useTranslations } from "@/app/lib/localization/client";

import { useId, useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { getMyServerLogParts } from "@/app/lib/hosting/server-files";
import { SERVER_LOG_PART_FILENAMES, type ServerLogPartFilename } from "../../../../supabase/functions/_shared/server-log-contract";
import { getSupabaseBrowserClient } from "@/app/lib/supabase/client";

function downloadHref(serverId: string, part?: ServerLogPartFilename) {
    const path = "/api/servers/" + encodeURIComponent(serverId) + "/logs/download";
    return part === undefined ? path : path + "?" + new URLSearchParams({ filename: part }).toString();
}

// Lists authenticated log parts and lets the browser save each attachment.
export function DownloadServerLogButton({ serverId, userId, className }: { serverId?: string; userId?: string; className: string }) {
    const { t } = useTranslations("managed-server");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [inventory, setInventory] = useState<{ serverId: string; userId: string; parts: readonly ServerLogPartFilename[] } | null>(null);
    const visible = inventory?.serverId === serverId && inventory?.userId === userId ? inventory : null;
    const parts = visible?.parts;
    const panelId = useId();
    const messages = {
        unavailable: t("log.unavailable"), invalid: t("log.invalid"),
    };

    async function run(task: (accessToken: string, serverId: string, userId: string) => Promise<void>) {
        if (!serverId || !userId || pending) return;
        setPending(true);
        setError("");
        try {
            const { data: { session } } = await getSupabaseBrowserClient(t("log.authentication")).auth.getSession();
            if (!session || session.user.id !== userId) throw new Error(t("downloadServerLogButton.authenticationChangedRefreshThePageAndTryAgain"));
            await task(session.access_token, serverId, userId);
        } catch (error) {
            setError(error instanceof Error ? error.message : t("downloadServerLogButton.theLogCouldNotBeDownloadedTryAgain"));
        } finally { setPending(false); }
    }

    function toggleParts() {
        if (parts) {
            setInventory(null);
            setError("");
            return;
        }
        void run(async (accessToken, target, owner) => {
            const filenames = await getMyServerLogParts(accessToken, target, messages);
            if (filenames.length === 0) {
                const link = document.createElement("a");
                link.href = downloadHref(target);
                link.download = "";
                link.click();
            } else {
                setInventory({ serverId: target, userId: owner, parts: filenames });
            }
        });
    }

    // Show missing entries only through the highest part the runner reported.
    const lastPart = parts?.at(-1);
    const rows = lastPart === undefined ? [] : SERVER_LOG_PART_FILENAMES.slice(0, SERVER_LOG_PART_FILENAMES.indexOf(lastPart) + 1);

    return <div className="relative inline-flex">
        <button type="button" disabled={!serverId || !userId || pending} onClick={toggleParts}
            aria-expanded={parts !== undefined} aria-controls={parts ? panelId : undefined}
            className={className}>
            {pending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
            {pending ? t("downloadServerLogButton.downloading") : t("downloadServerLogButton.downloadLogs")}
        </button>
        {visible && <div id={panelId} className="absolute top-full right-0 z-20 mt-1 w-72 max-w-[90vw] rounded-md border border-white/15 bg-surface-raised p-2 text-sm shadow-xl">
            <ul aria-label={t("downloadServerLogButton.downloadLogs")}>
                {rows.map(filename => <li key={filename}>
                    {visible.parts.includes(filename)
                        ? <a href={downloadHref(visible.serverId, filename)} download={filename}
                            className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left font-mono hover:bg-white/10 focus-visible:outline focus-visible:outline-2">
                            {filename}<Download className="size-4 shrink-0" aria-hidden="true" />
                        </a>
                        : <span className="flex justify-between gap-2 px-2 py-1.5 text-foreground-muted">
                            <span className="font-mono">{filename}</span><span>{t("log.partMissing")}</span>
                        </span>}
                </li>)}
            </ul>
            {error && <p role="alert" className="px-2 py-1 text-red-300">{error}</p>}
        </div>}
        {!parts && error && <p role="alert" className="absolute top-full right-0 z-20 mt-1 w-72 rounded-md border border-red-400/30 bg-surface-raised p-3 text-sm text-red-300 shadow-xl">{error}</p>}
    </div>;
}
