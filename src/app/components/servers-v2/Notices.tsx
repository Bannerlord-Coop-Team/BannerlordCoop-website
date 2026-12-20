"use client";

import { Info, LoaderCircle, RotateCw, TriangleAlert, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { V2ErrorCode, V2Operation } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { useDateTime } from "./format";
import { buttonClass } from "./styles";
import type { Tab } from "./tabs";
import type { ServerView } from "./use-server";
import { WorkspaceShell } from "./WorkspaceShell";

/** How long the API keeps a server whose membership ended (requirement 3.3). */
const GRACE_MILLISECONDS = 3 * 24 * 60 * 60_000;
/** Steps worth naming on top of their operation. */
const NAMED_STEPS = new Set(["pre_update_backup", "swap_image", "export", "stage", "loading_world"]);
/** Codes that end the visit, because asking again gives the same answer. */
const FINAL_CODES: ReadonlySet<V2ErrorCode | null> = new Set<V2ErrorCode>(["NOT_FOUND", "FORBIDDEN", "GONE"]);

/** Whether an error means this viewer has no server to show any more. */
export function isFinalProblem(code: V2ErrorCode | null): code is V2ErrorCode {
    return FINAL_CODES.has(code);
}

/** One highlighted message above the page: amber when something needs care, gold otherwise. */
function Banner({ warning = false, title, children, onDismiss }: { warning?: boolean; title?: string; children: ReactNode; onDismiss?: () => void }) {
    const { t } = useTranslations("server-v2");
    const Icon = warning ? TriangleAlert : Info;
    return <div role={warning ? "alert" : "status"} className={`flex items-start gap-3 rounded-md border px-4 py-3 text-sm ${warning ? "border-amber-400/40 bg-amber-400/[0.08]" : "border-gold/30 bg-gold/[0.06]"}`}>
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${warning ? "text-amber-300" : "text-gold"}`} />
        <div className="min-w-0 flex-1">
            {title && <p className="font-medium text-foreground">{title}</p>}
            <div className="leading-6 text-foreground-muted">{children}</div>
        </div>
        {onDismiss && <button type="button" onClick={onDismiss} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-white/15 px-3 text-xs text-foreground-muted hover:border-gold/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold"><X aria-hidden="true" className="size-3.5" />{t("notice.dismiss")}</button>}
    </div>;
}

/** Everything the viewer must know before using the page, shown only while it is true. */
export function ServerBanners({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const { server, status, problem, crashedAt } = view.state;
    const [dismissedCrash, setDismissedCrash] = useState<string | null>(null);
    if (server.deleted_at !== null) return <Banner warning>{t("page.deleted", { date: when(server.deleted_at) })}</Banner>;
    return <>
        {problem && <Banner warning>{t(`error.${problem}`)} {t("page.stale")}</Banner>}
        {server.grace_started_at !== null && <Banner warning title={t("grace.title")}>{t("grace.body", { date: when(Date.parse(server.grace_started_at) + GRACE_MILLISECONDS) })}</Banner>}
        {status?.kind === "HOST_UNREACHABLE" && <Banner warning title={t("unreachable.title")}>{t("unreachable.body")}</Banner>}
        {status?.kind === "HOST_OUT_OF_SERVICE" && <Banner title={t("state.outOfService")}>{t("error.HOST_OUT_OF_SERVICE")}</Banner>}
        {crashedAt !== null && crashedAt !== dismissedCrash && <Banner warning title={t("crash.title", { date: when(crashedAt) })} onDismiss={() => setDismissedCrash(crashedAt)}>{t("crash.body")}</Banner>}
        {status?.active_operation === "install" && <Banner title={t("install.title")}>{t("install.body")}</Banner>}
        <OperationNotice view={view} operations={["hibernate", "move", "recover", "delete"]} />
    </>;
}

/** Follows the listed operations: their progress while one runs, then whether it worked and, if not, why and what became of the server. */
export function OperationNotice({ view, operations }: { view: ServerView; operations: readonly V2Operation[] }) {
    const { t, number } = useTranslations("server-v2");
    const when = useDateTime();
    const { status, ended } = view.state;
    const running = status?.active_operation;
    if (status && running && operations.includes(running)) {
        const { current_step: step, progress_percent: percent } = status;
        return <div className="w-full max-w-xl rounded-lg border border-gold/25 bg-gold/[0.04] p-4 text-sm">
            <p role="status" className="flex items-center gap-2 font-medium text-foreground"><LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-gold motion-reduce:animate-none" />{t(`operation.${running}`)}{percent !== null && <span className="ml-auto tabular-nums">{number(percent / 100, { style: "percent" })}</span>}</p>
            {step !== null && NAMED_STEPS.has(step) && <p className="mt-2 text-foreground">{t(`step.${step}`)}</p>}
            {percent !== null && <div aria-hidden="true" className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gold transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} /></div>}
            <p className="mt-3 leading-6 text-foreground-muted">{t("operation.leave")}</p>
        </div>;
    }
    if (status?.kind === "BUSY" || ended === null || !operations.includes(ended.kind)) return null;
    const { kind, failure } = ended;
    return <p role={failure ? "alert" : "status"} className={`max-w-xl rounded-md border px-3 py-2 text-sm leading-6 ${failure ? "border-crimson/50 bg-crimson/10 text-red-200" : "border-gold/30 bg-gold/[0.06] text-foreground"}`}>
        <span className="font-medium">{t(failure ? "finished.failed" : "finished.worked", { operation: t(`operation.${kind}`) })}</span>
        {failure && ` ${t(`failure.${failure}`)}`}
        {/* This one reason already says what became of the server. */}
        {failure && failure !== "NO_VERSION_STARTED" && ` ${t(`after.${kind}`)}`}
        <span className="text-foreground-muted"> · {when(ended.finished_at)}</span></p>;
}

/** The page when the server cannot be shown: what happened, what to do, and the closed tabs. */
export function ServerProblem({ code, tab }: { code: V2ErrorCode; tab: Tab }) {
    const { t } = useTranslations("server-v2");
    return <WorkspaceShell name={t(isFinalProblem(code) ? `problem.${code}` : "problem.unavailable")} tab={tab} locked
        banner={<section role="alert" className="rounded-lg border border-gold/25 bg-gold/[0.04] p-4 text-sm leading-6">
            <p className="text-foreground-muted">{t(`error.${code}`)}</p>
            {!isFinalProblem(code) && <button type="button" onClick={() => window.location.reload()} className={`${buttonClass} mt-3`}><RotateCw aria-hidden="true" className="size-4" />{t("page.checkNow")}</button>}
        </section>}>
        <p className="rounded-lg border border-white/10 bg-surface p-5 text-sm text-foreground-muted">{t("problem.nothing")}</p>
    </WorkspaceShell>;
}
