import { hasExactKeys, isRecord } from "./dto-validation.ts";

export const SERVER_LOG_PART_FILENAMES = [
    "Coop_server.log", "Coop_server.log.1", "Coop_server.log.2", "Coop_server.log.3",
    "Coop_server.log.4", "Coop_server.log.5", "Coop_server.log.6", "Coop_server.log.7",
] as const;
export type ServerLogPartFilename = typeof SERVER_LOG_PART_FILENAMES[number];

export function requireServerLogPartFilename(value: unknown): ServerLogPartFilename {
    const filename = SERVER_LOG_PART_FILENAMES.find(name => name === value);
    if (filename === undefined) throw new Error("Invalid server log part filename");
    return filename;
}

export function parseServerLogParts(value: unknown): readonly ServerLogPartFilename[] {
    if (!isRecord(value) || !hasExactKeys(value, ["filenames"]) || !Array.isArray(value.filenames)
        || value.filenames.length > SERVER_LOG_PART_FILENAMES.length) throw new Error("Invalid server log parts");
    const filenames = new Set(Array.from(value.filenames, requireServerLogPartFilename));
    if (filenames.size !== value.filenames.length) throw new Error("Invalid server log parts");
    return SERVER_LOG_PART_FILENAMES.filter(filename => filenames.has(filename));
}

export const MAXIMUM_SERVER_LOG_BYTES = 100 * 1_048_576;

// Validates download headers without changing transport values or caller-selected diagnostics.
export function serverLogDownloadHeaders(
    headers: Headers, invalidMessage = "Invalid log download", expectedFilename?: ServerLogPartFilename,
) {
    const disposition = headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/iu.exec(disposition)?.[1];
    const filename = encoded ? decodeURIComponent(encoded) : /filename="([^"]+)"/iu.exec(disposition)?.[1];
    const length = headers.get("content-length");
    if (headers.get("content-type") !== "application/octet-stream"
        || !/^attachment;/iu.test(disposition) || !filename || filename.length > 255
        || (expectedFilename === undefined ? !/^[^/\\\p{Cc}]+\.log$/iu.test(filename)
            : requireServerLogPartFilename(expectedFilename) !== filename)
        || length === null || !/^\d+$/u.test(length) || Number(length) > MAXIMUM_SERVER_LOG_BYTES) {
        throw new Error(invalidMessage);
    }
    return { filename, byteSize: Number(length) };
}
