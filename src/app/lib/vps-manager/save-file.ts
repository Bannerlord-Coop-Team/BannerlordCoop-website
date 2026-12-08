// Gives the browser a file to save from memory; the object URL lives only long enough for the download to start.
const OBJECT_URL_LIFETIME_MILLISECONDS = 10_000;

/** Starts a browser download of `blob` as `filename` without storing it anywhere (BIL2, EXP6). */
export function saveFile(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MILLISECONDS);
}
