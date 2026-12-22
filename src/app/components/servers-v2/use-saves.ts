import { useCallback, useEffect, useState } from "react";
import type { V2File } from "@/app/lib/control-plane-v2/contract";
import { requestV2 } from "./client";
import { isReady, type NoticePlace, type ServerView } from "./use-server";

/** The save files on the server, loaded whenever it can be asked again; `place` tells why they could not be. */
export function useSaves(view: ServerView, place: NoticePlace) {
    /** Null until loaded. */
    const [files, setFiles] = useState<V2File[] | null>(null);
    const [loading, setLoading] = useState(false);
    const serverGuid = view.state.server.server_guid;
    const ready = isReady(view.state);
    const { report } = view;

    /** Shows the saves the server has now and returns them, or reports why it cannot and returns null. */
    const load = useCallback(async () => {
        setLoading(true);
        const result = await requestV2<V2File[]>(serverGuid, "saves");
        setLoading(false);
        if (!result.ok) {
            report(place, result);
            return null;
        }
        setFiles(result.data);
        return result.data;
    }, [place, report, serverGuid]);
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready]);

    return { files, loading, load };
}
