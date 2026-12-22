import { Play, RefreshCw } from "lucide-react";
import { useTranslations } from "@/app/lib/localization/client";
import { useDateTime } from "./format";
import { buttonClass, emptyClass, listClass } from "./styles";
import { useSaves } from "./use-saves";
import { isReady, isRunning, type ServerView } from "./use-server";
import { listAutosaves, type Autosave } from "./worlds";

/** The earlier saves the game itself keeps on the server, each of which can be played as a campaign of its own. */
export function Autosaves({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t, number } = useTranslations("server-v2");
    const when = useDateTime();
    const { files, loading, load } = useSaves(view, "backups");
    const ready = isReady(view.state);
    const autosaves = files && listAutosaves(files);

    /** Plays an autosave after a warning. The game may have saved since the list was made, which gives each autosave another name. */
    async function play({ world, savedAt }: Autosave) {
        const interruption = isRunning(view.state) ? `\n\n${t("campaigns.interrupts")}` : "";
        if (!window.confirm(t("autosaves.confirm", { name: world, date: when(savedAt) }) + interruption)) return;
        view.clearNotice("backups");
        const saved = await load();
        if (saved === null) return;
        const current = listAutosaves(saved).find((autosave) => autosave.world === world && autosave.savedAt === savedAt);
        if (current === undefined) return view.report("backups", { error: true, text: t("autosaves.gone") });
        await view.playAutosave(current.saveName);
    }

    return <section aria-labelledby="autosaves-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="autosaves-heading" className="text-sm font-semibold">{t("backups.autosaves")}</h3>
            <button type="button" disabled={!ready} onClick={() => { view.clearNotice("backups"); void load(); }} className={buttonClass}><RefreshCw aria-hidden="true" className="size-4" />{t("campaigns.refresh")}</button>
        </div>
        <p className="text-sm leading-6 text-foreground-muted">{t("autosaves.help")}</p>
        {blocked && <p className={emptyClass}>{blocked}</p>}
        {!blocked && autosaves === null && loading && <p role="status" className={emptyClass}>{t("backups.loading")}</p>}
        {!blocked && autosaves?.length === 0 && <p className={emptyClass}>{t("autosaves.empty")}</p>}
        {!blocked && autosaves !== null && autosaves.length > 0 && <ul className={listClass}>{autosaves.map((autosave) => <li key={autosave.saveName} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
                <p className="text-sm font-medium break-words">{autosave.world}</p>
                <p className="mt-1 text-sm text-foreground-muted">{when(autosave.savedAt)}{autosave.day !== null && ` · ${t("autosaves.day", { day: number(autosave.day) })}`}</p>
            </div>
            <button type="button" disabled={!ready} onClick={() => play(autosave)} className={`${buttonClass} shrink-0`}><Play aria-hidden="true" className="size-4" />{t("autosaves.load")}</button>
        </li>)}</ul>}
    </section>;
}
