"use client";

import { LoaderCircle } from "lucide-react";
import type { V2DisplayStatus } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import type { PowerAction } from "./use-server";

/** The name and tone of each state; a running operation is named instead. */
const STATES: Record<V2DisplayStatus["kind"], { name: string; tone: keyof typeof TONES }> = {
    LOADING: { name: "loading", tone: "busy" }, RUNNING: { name: "running", tone: "good" }, STOPPED: { name: "stopped", tone: "quiet" }, OFFLOADED: { name: "sleeping", tone: "quiet" },
    EXITED: { name: "crashed", tone: "bad" }, HOST_UNREACHABLE: { name: "unreachable", tone: "bad" }, HOST_OUT_OF_SERVICE: { name: "outOfService", tone: "bad" },
    BUSY: { name: "unknown", tone: "busy" }, DELETED: { name: "unknown", tone: "quiet" },
};
const TONES = { good: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200", bad: "border-red-400/40 bg-red-400/10 text-red-200", busy: "border-gold/40 bg-gold/10 text-gold", quiet: "border-white/20 bg-white/5 text-foreground-muted" };

/** The pill beside a server's name that says what it is doing, or that the page has lost touch with it. */
export function StatePill({ status, pending = null, reconnecting = false }: { status: V2DisplayStatus | null; pending?: PowerAction | null; reconnecting?: boolean }) {
    const { t } = useTranslations("server-v2");
    const { name, tone } = status === null ? { name: "unknown", tone: "quiet" as const } : STATES[status.kind];
    const busy = reconnecting || pending !== null || tone === "busy";

    /** The most urgent thing to say. */
    function label() {
        if (reconnecting) return t("state.reconnecting");
        if (pending !== null) return t(`state.${pending === "stop" ? "stopping" : "starting"}`);
        if (status?.active_operation) return t(`operation.${status.active_operation}`);
        return t(`state.${name}`);
    }

    return <span role="status" className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${TONES[busy ? "busy" : tone]}`}>
        {reconnecting ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" /> : <span aria-hidden="true" className={`size-1.5 rounded-full bg-current ${busy ? "animate-pulse motion-reduce:animate-none" : ""}`} />}{label()}</span>;
}
