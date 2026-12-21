"use client";

import { KeyRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { V2_MAX_PASSWORD_LENGTH, type V2ConfigFile } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { RestartOffer } from "./RestartOffer";
import { buttonClass, inputClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** The password players need to join: the API only ever tells whether there is one. */
export function PasswordCard({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const serverGuid = view.state.server.server_guid;
    const ready = isReady(view.state);
    /** Null until the API told. */
    const [isSet, setIsSet] = useState<boolean | null>(null);
    const [password, setPassword] = useState("");
    const [saving, setSaving] = useState(false);
    const [waiting, setWaiting] = useState(false);
    const { report } = view;

    /** Asks whether there is a password; a server that never started has no config yet. */
    const load = useCallback(async () => {
        const config = await requestV2<V2ConfigFile>(serverGuid, "config/server-config.json");
        if (!config.ok && config.code !== "NOT_FOUND") return report("password", config);
        setIsSet(config.ok && config.data.password_set === true);
    }, [report, serverGuid]);
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready]);

    /** Saves the new password, or removes the current one with null. */
    async function save(next: string | null) {
        setSaving(true);
        view.clearNotice("password");
        const result = await requestV2(serverGuid, "password", "PUT", { password: next });
        setSaving(false);
        if (!result.ok) return report("password", result);
        setPassword("");
        setIsSet(next !== null);
        setWaiting(true);
        report("password", { text: t(next === null ? "password.removed" : "password.saved") });
    }

    /** Sets what was typed. */
    function submit(event: FormEvent) {
        event.preventDefault();
        if (password !== "") void save(password);
    }

    return <Card headingId="password-heading" icon={KeyRound} title={t("password.title")}>
        {blocked && <p className="mb-3 text-sm leading-6 text-foreground-muted">{blocked}</p>}
        {!blocked && isSet !== null && <p className="mb-3 text-sm leading-6 text-foreground-muted">{t(isSet ? "password.on" : "password.off")}</p>}
        <form onSubmit={submit} className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1 text-sm font-medium">{t("password.new")}<input type="password" autoComplete="new-password" maxLength={V2_MAX_PASSWORD_LENGTH} value={password} disabled={!ready || saving} onChange={(event) => setPassword(event.target.value)} className={`${inputClass} mt-2`} /></label>
            <button type="submit" disabled={!ready || saving || password === ""} className={`${primaryButtonClass} shrink-0`}>{t(isSet ? "password.change" : "password.set")}</button>
            {isSet && <button type="button" disabled={!ready || saving} onClick={() => save(null)} className={`${buttonClass} shrink-0`}>{t("password.remove")}</button>}
        </form>
        <ActionNotice view={view} place="password" className="mt-3" />
        {waiting && <div className="mt-3"><RestartOffer view={view} place="password" onRestarted={() => setWaiting(false)} /></div>}
    </Card>;
}
