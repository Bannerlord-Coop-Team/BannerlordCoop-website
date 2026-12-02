/** A published row earns the page badge only with a clean, non-empty VirusTotal result. */
export function hasCleanReport(entry: { sha256?: string | null; virusTotalUrl?: string | null; detections?: string | null; analysed?: string | null }): boolean {
    return Boolean(entry.sha256 && entry.virusTotalUrl?.endsWith(entry.sha256) && /^0\/[1-9]\d*$/.test(entry.detections ?? "") && entry.analysed);
}
