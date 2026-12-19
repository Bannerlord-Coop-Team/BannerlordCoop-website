"use client";

import { Check, ChevronDown, Globe2, LockKeyhole } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { ActionNotice } from "./ui";
import type { ServerView } from "./use-server";

/** The header menu that makes the server public or private at once. */
export function VisibilityPicker({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const menu = useRef<HTMLDetailsElement>(null);
    const [saving, setSaving] = useState(false);
    const { server } = view.state;
    const label = t(`visibility.${server.visibility}`);
    const Icon = server.visibility === "public" ? Globe2 : LockKeyhole;

    useEffect(() => {
        /** Closes the open menu when the pointer or focus moves elsewhere. */
        function closeOutside(event: Event) {
            if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
        }
        document.addEventListener("pointerdown", closeOutside);
        document.addEventListener("focusin", closeOutside);
        return () => {
            document.removeEventListener("pointerdown", closeOutside);
            document.removeEventListener("focusin", closeOutside);
        };
    }, []);

    /** Closes the menu and returns focus to its button. */
    function close() {
        if (!menu.current) return;
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
    }

    /** Saves the choice, confirming first when it makes the server public. */
    async function choose(visibility: V2ServerView["visibility"]) {
        if (visibility === "public" && !window.confirm(t("visibility.publicConfirm"))) return;
        setSaving(true);
        const result = await requestV2<V2ServerView>(server.server_guid, "visibility", "PUT", { visibility });
        setSaving(false);
        if (!result.ok) return view.report("visibility", result);
        view.setServer(result.data);
        close();
    }

    return <details ref={menu} className="relative ml-auto" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
        <summary aria-label={t("visibility.edit", { label })} className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-md border border-white/15 bg-white/[0.03] px-3 py-2 text-sm text-foreground hover:border-gold/50 focus-visible:outline-2 focus-visible:outline-gold [&::-webkit-details-marker]:hidden"><Icon className="size-4" aria-hidden="true" />{saving ? t("saveBar.saving") : label}<ChevronDown className="size-3" aria-hidden="true" /></summary>
        <div className="absolute right-0 z-20 mt-2 w-64 max-w-[calc(100vw-3rem)] rounded-lg border border-white/15 bg-surface-raised p-1 shadow-xl">
            <div role="group" aria-label={t("visibility.label")}>{(["private", "public"] as const).map((value) => {
                const selected = value === server.visibility;
                const OptionIcon = value === "public" ? Globe2 : LockKeyhole;
                return <button key={value} type="button" disabled={saving || selected} aria-pressed={selected} onClick={() => choose(value)} className="flex min-h-10 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-default disabled:opacity-60"><OptionIcon className="size-4" aria-hidden="true" />{t(`visibility.${value}`)}{selected && <Check className="ml-auto size-4" aria-hidden="true" />}</button>;
            })}</div>
            <ActionNotice view={view} place="visibility" className="px-3 py-2" />
            <p className="border-t border-white/10 px-3 py-2 text-xs leading-5 text-foreground-muted">{t("visibility.help")}</p>
        </div>
    </details>;
}
