"use client";

import { Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { V2Manager } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { iconButtonClass, inputClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card } from "./ui";
import type { ServerView } from "./use-server";

/** The people who may manage the server, for its owner to add and remove. */
export function ManagersCard({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const serverGuid = view.state.server.server_guid;
    /** Null until the website told. */
    const [managers, setManagers] = useState<V2Manager[] | null>(null);
    const [email, setEmail] = useState("");
    const [saving, setSaving] = useState(false);
    const { report } = view;

    /** Reads the list. */
    const load = useCallback(async () => {
        const result = await requestV2<V2Manager[]>(serverGuid, "managers");
        if (!result.ok) return report("managers", result);
        setManagers(result.data);
    }, [report, serverGuid]);
    useEffect(() => {
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load]);

    /** Makes one change, says how it went and reads the list again; false when it was refused. */
    async function change(method: "POST" | "DELETE", body: object, done: string) {
        setSaving(true);
        view.clearNotice("managers");
        const result = await requestV2(serverGuid, "managers", method, body);
        if (result.ok) await load();
        report("managers", result.ok ? { text: done } : result);
        setSaving(false);
        return result.ok;
    }

    /** Adds the account that was typed. */
    async function add(event: FormEvent) {
        event.preventDefault();
        if (await change("POST", { email }, t("managers.added", { email }))) setEmail("");
    }

    /** Removes one after a question. */
    function remove(manager: V2Manager) {
        if (!window.confirm(t("managers.removeConfirm", { email: manager.email }))) return;
        void change("DELETE", { manager_user_id: manager.manager_user_id }, t("managers.removed", { email: manager.email }));
    }

    return <Card headingId="managers-heading" icon={Users} title={t("managers.title")}>
        <p className="mb-4 max-w-xl text-sm leading-6 text-foreground-muted">{t("managers.help")}</p>
        <div className="max-w-xl">
            <h3 className="text-sm font-medium">{t("managers.current")}</h3>
            {managers?.length === 0 && <p className="mt-2 text-sm text-foreground-muted">{t("managers.none")}</p>}
            {managers !== null && managers.length > 0 && <ul className={`mt-2 ${listClass}`}>{managers.map((manager) => <li key={manager.manager_user_id} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0 text-sm break-words">{manager.email}</span>
                <button type="button" disabled={saving} aria-label={t("managers.remove", { email: manager.email })} onClick={() => remove(manager)} className={`${iconButtonClass} hover:!text-red-300`}><Trash2 aria-hidden="true" className="size-4" /></button>
            </li>)}</ul>}
            <form onSubmit={add} className="mt-5">
                <label htmlFor="manager-email" className="block text-sm font-medium">{t("managers.email")}</label>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row"><input id="manager-email" type="email" required placeholder="friend@example.com" value={email} disabled={saving} onChange={(event) => setEmail(event.target.value)} className={inputClass} /><button type="submit" disabled={saving} className={`${primaryButtonClass} shrink-0`}>{t("managers.add")}</button></div>
            </form>
            <ActionNotice view={view} place="managers" className="mt-3" />
        </div>
    </Card>;
}
