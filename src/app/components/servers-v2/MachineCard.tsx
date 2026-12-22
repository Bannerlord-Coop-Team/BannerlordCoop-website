"use client";

import { LifeBuoy, Moon, Server, Truck } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { V2MoveDestination } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2, type V2Result } from "./client";
import { useDateTime } from "./format";
import { buttonClass, inputClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, Modal } from "./ui";
import { isAsleep, isReady, type ServerView } from "./use-server";

/** Puts the server to sleep, or moves it to another machine. */
export function MachineCard({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const [moving, setMoving] = useState(false);
    const ready = isReady(view.state);

    /** Confirms what sleep means for the players before it starts. */
    function hibernate() {
        if (window.confirm(t("hibernate.confirm", { name: view.state.server.name }))) void view.operate("machine", "hibernate");
    }

    return <Card headingId="machine-heading" icon={Server} title={t("machine.title")}>
        {isAsleep(view.state) && <p className="mb-4 text-sm leading-6">{t("machine.asleep")}</p>}
        <div className="space-y-4">
            <MachineAction help={t("hibernate.help")}><button type="button" disabled={!ready} onClick={hibernate} className={buttonClass}><Moon aria-hidden="true" className="size-4" />{t("hibernate.button")}</button></MachineAction>
            <MachineAction help={t("move.help")}><button type="button" disabled={!ready} onClick={() => setMoving(true)} className={buttonClass}><Truck aria-hidden="true" className="size-4" />{t("move.button")}</button></MachineAction>
        </div>
        <ActionNotice view={view} place="machine" className="mt-3" />
        {moving && <MoveDialog view={view} onClose={() => setMoving(false)} />}
    </Card>;
}

/** What an action is for, beside its button. */
function MachineAction({ help, children }: { help: string; children: ReactNode }) {
    return <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-xl text-sm leading-6 text-foreground-muted">{help}</p>
        <div className="shrink-0">{children}</div>
    </div>;
}

/** Offers the Regions the server can move to right now and says what a move does. */
function MoveDialog({ view, onClose }: { view: ServerView; onClose: () => void }) {
    const { t } = useTranslations("server-v2");
    const { server_guid: serverGuid, region_code: home } = view.state.server;
    /** Null until loaded. */
    const [found, setFound] = useState<V2Result<V2MoveDestination[]> | null>(null);
    const [chosen, setChosen] = useState(home);
    useEffect(() => { void requestV2<V2MoveDestination[]>(serverGuid, "move").then(setFound); }, [serverGuid]);

    const regions = found?.ok ? found.data : [];
    const free = regions.filter(({ free_slots }) => free_slots > 0);
    const region = (free.find(({ region_code }) => region_code === chosen) ?? free.at(0))?.region_code;

    /** Starts the move, whose progress the page shows above its tabs. */
    function move() {
        onClose();
        void view.operate("machine", "move", { region_code: region });
    }

    return <Modal title={t("move.title")} onClose={onClose}>
        <div className="mt-5 space-y-4 text-sm leading-6">
            <p className="text-foreground-muted">{t("move.warning")}</p>
            {found === null && <p role="status">{t("move.loading")}</p>}
            {found?.ok === false && <p role="alert" className="text-red-300">{t(`error.${found.code}`)}</p>}
            {found?.ok && region === undefined && <p role="status">{t("move.none")}</p>}
            {region !== undefined && <label className="block">{t("move.region")}<select value={region} onChange={(event) => setChosen(event.target.value)} className={`${inputClass} mt-2`}>{regions.map(({ region_code, free_slots }) =>
                <option key={region_code} value={region_code} disabled={free_slots === 0}>{`${region_code} · ${t("move.free", { count: free_slots })}`}</option>)}</select></label>}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={region === undefined || !isReady(view.state)} onClick={move} className={primaryButtonClass}>{t("move.confirm")}</button>
        </div>
    </Modal>;
}

/** Brings a server whose machine is gone back on another one, from its newest backup. */
export function RecoverServer({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const { server, backups, notices } = view.state;
    const [asking, setAsking] = useState(false);
    const newest = backups?.at(0);

    /** Confirms what is lost before the recovery starts. */
    async function recover(date: string) {
        if (!window.confirm(t("recover.confirm", { name: server.name, date }))) return;
        setAsking(true);
        await view.operate("recover", "recover");
        setAsking(false);
    }

    return <div className="mt-2 space-y-2">
        <p>{t(backups?.length === 0 ? "recover.noBackup" : "recover.help")}</p>
        {newest && <button type="button" disabled={asking} onClick={() => recover(when(newest.created_at))} className={buttonClass}><LifeBuoy aria-hidden="true" className="size-4" />{t("recover.button")}</button>}
        {notices.recover?.code === "PLACEMENT_CONFLICT" ? <p role="alert" className="text-red-300">{t("recover.tooEarly")}</p> : <ActionNotice view={view} place="recover" />}
    </div>;
}
