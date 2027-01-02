"use client";

import { Globe2, KeyRound, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { clearPrivateViews, clearOtherPrivateViews, onPrivateViewClear } from "@/app/lib/auth/private-views";
import { setManagedServerAccess, viewManagedServerPassword } from "@/app/servers/managed-server-actions";
import type { ServerAccessInput, ServerVisibility } from "../../../../supabase/functions/_shared/server-visibility-contract";
import { fileButtonClass, filePrimaryButtonClass } from "./server-file-styles";
import { WorkspaceCard, workspaceNoticeClass } from "./server-workspace-ui";

/** A response may outlive the tab, the signed-in session, or the request that started it. */
function useDisclosure<T>() {
    const [value, setValue] = useState<T>();
    const active = useRef<symbol | null>(null);
    const hide = useCallback(() => {
        active.current = null;
        setValue(undefined);
    }, []);
    useEffect(() => {
        const unsubscribe = onPrivateViewClear(hide);
        return () => { active.current = null; unsubscribe(); };
    }, [hide]);
    function begin() {
        const request = Symbol();
        active.current = request;
        return (next: T) => { if (active.current === request) setValue(next); };
    }
    return { value, begin, hide };
}

export function CurrentGamePassword({ serverId }: { serverId: string }) {
    const { t } = useTranslations("managed-server");
    const { value, begin, hide } = useDisclosure<Awaited<ReturnType<typeof viewManagedServerPassword>> | "loading">();
    const pending = value === "loading";
    const result = pending ? undefined : value;
    async function toggle() {
        if (pending) return;
        if (result) return hide();
        const accept = begin();
        accept("loading");
        try { accept(await viewManagedServerPassword(serverId)); }
        catch { accept(null); }
    }
    return <div className="mb-3 text-sm">
        {/* Keep the same focusable button across loading, reveal and dismissal. */}
        <button type="button" className={fileButtonClass} aria-disabled={pending} aria-expanded={!!result}
            onClick={toggle}>{t(result ? "notices.dismiss" : "access.showPassword")}</button>
        {result === null && <p role="status">{t("access.viewFailed")}</p>}
        {result && (result.password === null
            ? <p role="status">{t(result.restartPending ? "access.openAfterRestart" : "access.noPassword")}</p>
            : <PasswordValue password={result.password} restartPending={result.restartPending} />)}
    </div>;
}

function PasswordValue({ password, restartPending }: { password: string; restartPending: boolean }) {
    const { t } = useTranslations("managed-server");
    const [feedback, setFeedback] = useState("");
    async function copy() {
        try { await navigator.clipboard.writeText(password); setFeedback(t("move.copied")); }
        catch { setFeedback(t("access.copyFailed")); }
    }
    return <div className="my-3 flex flex-wrap items-center gap-2">
        {restartPending && <p className="w-full" role="status">{t("access.passwordAfterRestart")}</p>}
        <code dir="auto" className="min-w-0 select-all whitespace-pre-wrap break-all text-base">{password}</code>
        <button type="button" className={fileButtonClass} onClick={copy}>{t("access.copyPassword")}</button>
        <span role="status">{feedback}</span>
    </div>;
}

/** Configured access is distinct from whether a running game has applied it yet. */
export function ServerAccessPanel({ serverId, expectedUpdatedAt, serverAccess, serverAccessPending, visibility, running, busy, currentPassword, children }: {
    serverId: string; expectedUpdatedAt: string; serverAccess: "open" | "password"; serverAccessPending?: boolean; visibility: ServerVisibility;
    running: boolean; busy: boolean; currentPassword?: ReactNode; children: ReactNode;
}) {
    const { t } = useTranslations("managed-server");
    const { t: shared } = useTranslations("server-common");
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const [editing, setEditing] = useState(false);
    const [generate, setGenerate] = useState(true);
    const [password, setPassword] = useState("");
    const { value: generated, begin, hide } = useDisclosure<{ value: string; from: string; to: string; pending: boolean }>();
    // A generated value can span the refresh that applied it, never a later password change.
    const secret = generated && [generated.from, generated.to].includes(expectedUpdatedAt) ? generated.value : null;
    const [notice, setNotice] = useState<{ text: string; warnRestart?: boolean } | null>(null);
    const attempt = useRef<{ access: ServerVisibility; revision: string; id: string } | null>(null);
    const disabled = pending || busy;
    const listed = visibility === "public";
    const open = serverAccess === "open";
    const configured = listed === open ? visibility : null;
    const state = configured ? shared(`access.${configured}Help`) : t(listed ? "access.listedProtected" : "access.unlistedOpen");
    const current = serverAccessPending === false ? configured : null;

    function change(access: ServerVisibility) {
        if (disabled || (access === "private" && !generate && !password)) return;
        const warning = [access === "public" && shared("access.confirm"), running && t("access.restart")].filter(Boolean).join("\n\n");
        if (warning && !window.confirm(warning)) return;
        // A refresh may already reflect a committed rotation. Replay its original revision and ID together.
        if (attempt.current?.access !== access) {
            attempt.current = { access, revision: expectedUpdatedAt, id: crypto.randomUUID() };
        }
        const { id: requestId, revision } = attempt.current;
        const input: ServerAccessInput = access === "public" ? { serverId, expectedUpdatedAt: revision, access }
            : { serverId, expectedUpdatedAt: revision, access, password: generate ? null : password };
        clearPrivateViews();
        const accept = begin();
        setNotice(null);
        startTransition(async () => {
            try {
                const result = await setManagedServerAccess(input, requestId);
                if (result.ok || result.rejected) attempt.current = null;
                setNotice({ text: result.message, warnRestart: result.ok && result.warnRestart });
                if (result.ok) {
                    if (result.generatedPassword) accept({ value: result.generatedPassword, from: revision, to: result.updatedAt, pending: result.restartPending });
                    setPassword("");
                    setEditing(false);
                }
            } catch {
                setNotice({ text: t("access.unconfirmed") });
            }
            // A sibling tab may have started a read while this change was in flight.
            clearOtherPrivateViews();
            router.refresh();
        });
    }

    return <WorkspaceCard headingId="server-access-heading" title={shared("access.title")} icon={KeyRound}
        description={<span role="status" className={serverAccessPending ? "text-gold" : undefined}>
            {t(serverAccessPending ? "access.pending" : "access.configured", { state })}{" "}
            {serverAccessPending === undefined && t("access.afterRestart")}{" "}
            {serverAccessPending !== false && !open && t("access.pendingPrivate")}
        </span>}>
        {!pending && !secret && (open && serverAccessPending !== undefined
            ? <p className="mb-3 text-sm">{t(serverAccessPending ? "access.openAfterRestart" : "access.noPassword")}</p> : currentPassword)}
        <fieldset disabled={disabled} className="min-w-0 space-y-4">
            <legend className="sr-only">{shared("access.title")}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
                {(["private", "public"] as const).map(value => {
                    const Icon = value === "private" ? LockKeyhole : Globe2;
                    return <button key={value} type="button" aria-pressed={current === value} disabled={value === "public" && current === value}
                        onClick={() => value === "public" ? change("public") : setEditing(true)}
                        className="rounded-md border border-white/15 px-4 py-3 text-left enabled:hover:border-gold focus-visible:outline-2 focus-visible:outline-gold aria-pressed:border-gold/60 aria-pressed:bg-gold/5">
                        <span className="flex items-center gap-2 text-sm font-semibold"><Icon aria-hidden="true" className="size-4 text-gold" />{shared(`access.${value}`)}</span>
                        <span className="mt-1 block text-sm text-foreground-muted">{shared(`access.${value}Help`)}</span>
                    </button>;
                })}
            </div>
            {editing && <form className="max-w-xl space-y-3 text-sm" onSubmit={event => { event.preventDefault(); change("private"); }}>
                <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-gold" checked={generate}
                    onChange={event => { attempt.current = null; setGenerate(event.target.checked); setPassword(""); }} />{t("access.generate")}</label>
                {!generate && <label className="block">{t("controls.newGamePassword")}
                    <input type="password" required maxLength={128} autoComplete="new-password" value={password}
                        className="mt-2 block min-h-11 w-full rounded-md border border-white/15 bg-background px-3 focus-visible:outline-gold"
                        onChange={event => { attempt.current = null; setPassword(event.target.value); }} />
                </label>}
                <div className="flex flex-wrap gap-2">
                    <button type="submit" className={filePrimaryButtonClass}>{t("access.savePrivate")}</button>
                    <button type="button" className={fileButtonClass} onClick={() => { attempt.current = null; setPassword(""); setEditing(false); }}>{t("transfers.cancel")}</button>
                </div>
            </form>}
        </fieldset>
        <p role="status" className="mt-3 text-sm text-foreground-muted">
            {pending ? t("controls.saving") : notice && <>
                {notice.warnRestart && serverAccessPending !== false && t("access.queued")} {notice.text}
            </>}
        </p>
        {secret && <div className={`mt-3 ${workspaceNoticeClass}`}>
            <p>{t("access.generated")}</p>
            <PasswordValue password={secret} restartPending={expectedUpdatedAt === generated?.to ? !!serverAccessPending : !!generated?.pending} />
            <button type="button" className={fileButtonClass} onClick={hide}>{t("notices.dismiss")}</button>
        </div>}
        <details className="mt-3 border-t border-white/10 pt-3 text-sm">
            <summary className="cursor-pointer text-gold">{t("access.passwordOnly")}</summary>
            <fieldset className="mt-3 min-w-0" disabled={pending}>{children}</fieldset>
        </details>
    </WorkspaceCard>;
}
