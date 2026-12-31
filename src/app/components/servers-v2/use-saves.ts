import { useCallback, useEffect, useState } from "react";
import type { V2ErrorCode, V2File } from "@/app/lib/control-plane-v2/contract";
import { requestV2 } from "./client";
import { isReady, type ServerView } from "./use-server";

/** The save files on the server, loaded whenever it can be asked again, or why they could not be. */
export function useSaves(view: ServerView) {
    /** Null until loaded. */
    const [files, setFiles] = useState<V2File[] | null>(null);
    /** Why the last load failed. */
    const [problem, setProblem] = useState<V2ErrorCode | null>(null);
    const serverGuid = view.state.server.server_guid;
    const ready = isReady(view.state);

    /** Shows the saves the server has now and returns them, or tells why it cannot and returns null. */
    const load = useCallback(async () => {
        setProblem(null);
        const result = await requestV2<V2File[]>(serverGuid, "saves");
        if (!result.ok) {
            setProblem(result.code);
            return null;
        }
        setFiles(result.data);
        return result.data;
    }, [serverGuid]);
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready]);

    return { files, problem, load };
}
