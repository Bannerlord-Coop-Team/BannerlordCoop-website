import { useCallback, useEffect, useRef, useState } from "react";
import type { V2ErrorCode, V2UploadArea } from "@/app/lib/control-plane-v2/contract";
import { uploadFile, type NamedFile } from "./upload";

export type UploadProgress = { arrived: number; total: number };

/** Uploads files one after another and tells how much of them has arrived; leaving the page ends it. */
export function useUpload(serverGuid: string) {
    const [progress, setProgress] = useState<UploadProgress | null>(null);
    const leave = useRef<AbortController | null>(null);
    // An upload nobody sees any more could replace a newer one.
    useEffect(() => () => leave.current?.abort(), []);

    /** Uploads all files; the first refusal ends it and says which file it was. Null when all arrived. */
    const upload = useCallback(async (area: V2UploadArea, files: readonly NamedFile[]): Promise<{ name: string; code: V2ErrorCode } | null> => {
        setProgress({ arrived: 0, total: files.reduce((bytes, { file }) => bytes + file.size, 0) });
        leave.current = new AbortController();
        try {
            for (const file of files) {
                const result = await uploadFile(serverGuid, area, file, leave.current.signal, (bytes) => setProgress((before) => before && { ...before, arrived: before.arrived + bytes }));
                if (!result.ok) return { name: file.name, code: result.code };
            }
            return null;
        } finally {
            setProgress(null);
        }
    }, [serverGuid]);

    return { progress, upload };
}
