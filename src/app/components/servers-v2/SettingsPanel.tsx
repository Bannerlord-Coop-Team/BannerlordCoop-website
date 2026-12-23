"use client";

import { Globe2, LockKeyhole, Search, Settings2 } from "lucide-react";
import { useState } from "react";
import { V2_MAX_NAME_LENGTH, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { CrashHistory } from "./CrashHistory";
import { DeleteServer } from "./DeleteServer";
import { useTimeZone } from "./format";
import { MachineCard } from "./MachineCard";
import { MaintenanceWindow, maintenanceRequest, timeOfDay } from "./MaintenanceWindow";
import { ManagersCard } from "./ManagersCard";
import { OperationNotice } from "./Notices";
import { PasswordCard } from "./PasswordCard";
import { inputClass, noticeClass } from "./styles";
import { ActionNotice, Card, CopyButton, SaveBar } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** The release channels the website offers; a server on another tag also keeps its own. */
const CHANNELS = ["stable", "nightly"];
/** `sha256:` and enough of the hash to tell two releases apart. */
const SHORT_DIGEST_LENGTH = 19;
const VISIBILITIES = [{ value: "private", icon: LockKeyhole }, { value: "public", icon: Globe2 }] as const;

/** Names a release channel; a tag without a name is shown as it is. */
function useChannelLabel() {
    const { t } = useTranslations("server-v2");
    return (channel: string) => CHANNELS.includes(channel) ? t(`channel.${channel}`) : channel;
}

/** The settings tab; only the owner sees managers and deletion. */
export function SettingsPanel({ view, blocked, isOwner }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null; isOwner: boolean }) {
    return <>
        <OperationNotice view={view} operations={["update"]} />
        <ServerSettingsCard view={view} />
        {isOwner && <ManagersCard view={view} />}
        <PasswordCard view={view} blocked={blocked} />
        <CrashHistory crashes={view.state.server.crash_notices} />
        <MachineCard view={view} />
        {isOwner && <DeleteServer view={view} />}
    </>;
}

/** What the viewer chose instead of the current value, or null when that is nothing new. */
const changedFrom = <T,>(current: T, chosen: T | null) => chosen === current ? null : chosen;

/** The searchable settings form with its save bar. */
function ServerSettingsCard({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const channelLabel = useChannelLabel();
    const { server } = view.state;
    const ready = isReady(view.state);
    const [search, setSearch] = useState("");
    // Null while unchanged, so the form keeps following the server.
    const [name, setName] = useState<string | null>(null);
    const [visibility, setVisibility] = useState<V2ServerView["visibility"] | null>(null);
    const [windowTime, setWindowTime] = useState<string | null>(null);
    const [channel, setChannel] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const newName = changedFrom(server.name, name?.trim() ?? null);
    const newVisibility = changedFrom(server.visibility, visibility);
    const timeZone = useTimeZone();
    const currentWindow = timeOfDay(server.maintenance_at, timeZone);
    const newWindow = changedFrom(currentWindow, windowTime);
    const newChannel = changedFrom(server.release_channel, channel);
    /** The changes the API applies at once; each has an address of its own. */
    const changes: { path: string; body: object; saved: () => void }[] = [];
    if (newName !== null) changes.push({ path: "name", body: { name: newName }, saved: () => setName(null) });
    if (newVisibility !== null) changes.push({ path: "visibility", body: { visibility: newVisibility }, saved: () => setVisibility(null) });
    if (newWindow !== null) changes.push({ path: "maintenance", body: maintenanceRequest(newWindow, timeZone), saved: () => setWindowTime(null) });
    const discard = () => { setName(null); setVisibility(null); setWindowTime(null); setChannel(null); };

    /** Saves the changes that apply at once, then switches the channel, which reinstalls the server. */
    async function save() {
        if (newVisibility === "public" && !window.confirm(t("visibility.publicConfirm"))) return;
        setSaving(true);
        view.clearNotice("settings");
        for (const { path, body, saved } of changes) {
            const result = await requestV2<V2ServerView>(server.server_guid, path, "PUT", body);
            if (!result.ok) {
                setSaving(false);
                return view.report("settings", result);
            }
            view.setServer(result.data);
            saved();
        }
        const accepted = newChannel === null || await view.operate("settings", "update", { target_image_ref: newChannel });
        setSaving(false);
        if (accepted) setChannel(null);
    }

    const chosen = visibility ?? server.visibility;
    const rows = [
        {
            id: "name", label: t("settings.name"), text: server.name,
            control: <>
                <input aria-label={t("settings.name")} aria-invalid={newName === ""} aria-describedby="name-help" maxLength={V2_MAX_NAME_LENGTH} disabled={saving} value={name ?? server.name} onChange={(event) => setName(event.target.value)} className={inputClass} />
                <p id="name-help" className={`mt-1 text-xs leading-5 ${newName === "" ? "text-red-300" : "text-foreground-muted"}`}>{t(newName === "" ? "settings.nameEmpty" : "settings.nameHelp")}</p>
            </>,
        },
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
        {
            id: "maintenance", label: t("settings.maintenance"), text: "",
            control: <MaintenanceWindow current={currentWindow} value={windowTime ?? currentWindow} channel={channel ?? server.release_channel} disabled={saving} onChange={setWindowTime} />,
        },
        {
            id: "version", label: t("settings.version"), text: server.image_digest ?? "",
            control: server.image_digest === null ? <p className="text-sm leading-6 text-foreground-muted sm:pt-2">{t("settings.versionUnknown")}</p>
                : <div className="flex flex-wrap items-center gap-3"><code className="text-sm text-foreground-muted">{server.image_digest.slice(0, SHORT_DIGEST_LENGTH)}</code><CopyButton text={server.image_digest} label={t("settings.copyVersion")} /></div>,
        },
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
        <SaveBar dirty={changes.length > 0 || newChannel !== null} saving={saving} disabled={newName === "" || (newChannel !== null && !ready)} hint={t("settings.saveHint")} saveLabel={t("settings.save")} onDiscard={discard} onSave={save}>
            <ActionNotice view={view} place="settings" className="mt-2" />
        </SaveBar>
    </Card>;
}
