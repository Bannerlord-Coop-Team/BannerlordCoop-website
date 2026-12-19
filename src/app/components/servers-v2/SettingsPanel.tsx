"use client";

import { CloudDownload, Download, Globe2, KeyRound, LockKeyhole, ScrollText, Search, Settings2, Users, Wrench, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { DeleteServer } from "./DeleteServer";
import { OperationNotice } from "./Notices";
import { buttonClass, inputClass, listClass, noticeClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, NotAvailableYet, SaveBar } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** The release channels the website offers; a server on another tag also keeps its own. */
const CHANNELS = ["stable", "nightly"];
const VISIBILITIES = [{ value: "private", icon: LockKeyhole }, { value: "public", icon: Globe2 }] as const;

/** Names a release channel; a tag without a name is shown as it is. */
export function useChannelLabel() {
    const { t } = useTranslations("server-v2");
    return (channel: string) => CHANNELS.includes(channel) ? t(`channel.${channel}`) : channel;
}

/** The settings tab; only the owner sees managers, password and deletion. */
export function SettingsPanel({ view, isOwner }: { view: ServerView; isOwner: boolean }) {
    return <>
        <MaintenanceCard view={view} />
        <ServerSettingsCard view={view} />
        {isOwner && <><ManagersCard /><PasswordCard /><DeleteServer view={view} /></>}
    </>;
}

/** The rare housekeeping actions: update now and the log download. */
function MaintenanceCard({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const channelLabel = useChannelLabel();
    const { server } = view.state;

    /** Confirms the interruption, then installs the newest version of the current channel. */
    function update() {
        if (window.confirm(t("update.confirm", { name: server.name }))) void view.operate("update", "update", { target_image_ref: server.release_channel });
    }

    return <Card headingId="maintenance-heading" icon={Wrench} title={t("maintenance.title")}>
        <ul className={listClass}>
            <MaintenanceRow icon={CloudDownload} title={t("update.title")} description={t("update.description", { channel: channelLabel(server.release_channel) })}>
                <button type="button" disabled={!isReady(view.state)} onClick={update} className={buttonClass}><Download aria-hidden="true" className="size-4" />{t("update.now")}</button>
            </MaintenanceRow>
            <MaintenanceRow icon={ScrollText} title={t("log.title")} description={t("log.description")}>
                <NotAvailableYet compact><button type="button" className={buttonClass}><Download aria-hidden="true" className="size-4" />{t("log.download")}</button></NotAvailableYet>
            </MaintenanceRow>
        </ul>
        <div className="mt-4 space-y-3 empty:hidden"><OperationNotice view={view} operations={["update"]} /><ActionNotice view={view} place="update" /></div>
    </Card>;
}

/** One maintenance action: what it is on the left, its button on the right. */
function MaintenanceRow({ icon: Icon, title, description, children }: { icon: LucideIcon; title: string; description: string; children: ReactNode }) {
    return <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex min-w-0 items-start gap-3">
            <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-gold/25 bg-gold/10 text-gold"><Icon className="size-4" /></span>
            <div className="min-w-0"><p className="text-sm font-medium">{title}</p><p className="mt-0.5 text-sm leading-6 text-foreground-muted [overflow-wrap:anywhere]">{description}</p></div>
        </div>
        <div className="shrink-0 pl-12 sm:pl-0">{children}</div>
    </li>;
}

/** The searchable settings form with its save bar. */
function ServerSettingsCard({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const channelLabel = useChannelLabel();
    const { server } = view.state;
    const ready = isReady(view.state);
    const [search, setSearch] = useState("");
    // Null while unchanged, so the form keeps following the server.
    const [visibility, setVisibility] = useState<V2ServerView["visibility"] | null>(null);
    const [channel, setChannel] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const newVisibility = visibility !== null && visibility !== server.visibility ? visibility : null;
    const newChannel = channel !== null && channel !== server.release_channel ? channel : null;
    const discard = () => { setVisibility(null); setChannel(null); };

    /** Saves the visibility, then switches the channel, which reinstalls the server. */
    async function save() {
        if (newVisibility === "public" && !window.confirm(t("visibility.publicConfirm"))) return;
        setSaving(true);
        view.clearNotice();
        if (newVisibility !== null) {
            const result = await requestV2<V2ServerView>(server.server_guid, "visibility", "PUT", { visibility: newVisibility });
            if (!result.ok) {
                setSaving(false);
                return view.report("settings", result);
            }
            view.setServer(result.data);
            setVisibility(null);
        }
        const accepted = newChannel === null || await view.operate("settings", "update", { target_image_ref: newChannel });
        setSaving(false);
        if (accepted) setChannel(null);
    }

    const chosen = visibility ?? server.visibility;
    const rows = [
        { id: "name", label: t("settings.name"), text: "", control: <NotAvailableYet><input aria-label={t("settings.name")} defaultValue={server.name} className={inputClass} /></NotAvailableYet> },
        {
            id: "visibility", label: t("visibility.label"), text: `${t("visibility.private")} ${t("visibility.public")}`,
            control: <div role="radiogroup" aria-label={t("visibility.label")} className="grid gap-2 sm:grid-cols-2">{VISIBILITIES.map(({ value, icon: Icon }) =>
                <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 hover:border-gold/40 ${chosen === value ? "border-gold/50 bg-gold/5" : "border-white/15"}`}>
                    <input type="radio" name="visibility" disabled={saving} checked={chosen === value} onChange={() => setVisibility(value)} className="mt-1 accent-gold" />
                    <span><span className="flex items-center gap-2 text-sm font-medium"><Icon className={`size-4 ${chosen === value ? "text-gold" : "text-foreground-muted"}`} aria-hidden="true" />{t(`visibility.${value}`)}</span><span className="mt-0.5 block text-xs leading-5 text-foreground-muted">{t(`visibility.${value}Help`)}</span></span>
                </label>)}</div>,
        },
        {
            id: "channel", label: t("settings.channel"), text: CHANNELS.map(channelLabel).join(" "),
            control: <>
                <select aria-label={t("settings.channel")} value={channel ?? server.release_channel} disabled={!ready || saving} onChange={(event) => setChannel(event.target.value)} className={inputClass}>{[...new Set([server.release_channel, ...CHANNELS])].map((value) => <option key={value} value={value}>{channelLabel(value)}</option>)}</select>
                {newChannel !== null && <p className={`mt-3 ${noticeClass}`}>{t("settings.channelHelp")}</p>}
            </>,
        },
        { id: "window", label: t("settings.window"), text: "", control: <NotAvailableYet><select aria-label={t("settings.window")} className={inputClass} /></NotAvailableYet> },
    ];
    const term = search.trim().toLocaleLowerCase();
    const shown = rows.filter((row) => `${row.label} ${row.text}`.toLocaleLowerCase().includes(term));

    return <Card headingId="settings-heading" icon={Settings2} flush title={t("settings.title")} actions={<div className="relative w-full sm:w-64">
        <Search aria-hidden="true" className="pointer-events-none absolute top-3 left-3 size-4 text-foreground-muted" />
        <input type="search" aria-label={t("settings.search")} placeholder={t("settings.search")} value={search} onChange={(event) => setSearch(event.target.value)} className={`${inputClass} pl-9`} />
    </div>}>
        <div className="divide-y divide-white/10">
            {shown.map(({ id, label, control }) => <div key={id} className="grid gap-2 px-5 py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-6"><div className="text-sm font-medium sm:pt-2.5">{label}</div><div className="max-w-xl min-w-0">{control}</div></div>)}
            {shown.length === 0 && <p role="status" className="px-5 py-6 text-center text-sm text-foreground-muted">{t("settings.noMatch")}</p>}
        </div>
        <SaveBar dirty={newVisibility !== null || newChannel !== null} saving={saving} disabled={newChannel !== null && !ready} hint={t("settings.saveHint")} saveLabel={t("settings.save")} onDiscard={discard} onSave={save}>
            <ActionNotice view={view} place="settings" className="mt-2" />
        </SaveBar>
    </Card>;
}

/** The people who may manage the server. */
function ManagersCard() {
    const { t } = useTranslations("server-v2");
    return <Card headingId="managers-heading" icon={Users} title={t("managers.title")}>
        <NotAvailableYet className="max-w-xl">
            <h3 className="text-sm font-medium">{t("managers.current")}</h3>
            <label htmlFor="manager-email" className="mt-5 block text-sm font-medium">{t("managers.email")}</label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row"><input id="manager-email" type="email" placeholder="friend@example.com" className={inputClass} /><button type="button" className={`${primaryButtonClass} shrink-0`}>{t("managers.add")}</button></div>
        </NotAvailableYet>
    </Card>;
}

/** The password players need to join. */
function PasswordCard() {
    const { t } = useTranslations("server-v2");
    return <Card headingId="password-heading" icon={KeyRound} title={t("password.title")}>
        <NotAvailableYet className="max-w-xl">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end"><label className="min-w-0 flex-1 text-sm font-medium">{t("password.new")}<input type="password" autoComplete="new-password" className={`${inputClass} mt-2`} /></label><button type="button" className={`${primaryButtonClass} shrink-0`}>{t("password.set")}</button></div>
        </NotAvailableYet>
    </Card>;
}
