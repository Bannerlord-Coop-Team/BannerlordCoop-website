export const MAXIMUM_SERVER_LOG_BYTES = 100 * 1_048_576;

// Validates download headers without changing transport values or caller-selected diagnostics.
export function serverLogDownloadHeaders(headers: Headers, invalidMessage = "Invalid log download") {
    const disposition = headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/iu.exec(disposition)?.[1];
    const filename = encoded ? decodeURIComponent(encoded) : /filename="([^"]+)"/iu.exec(disposition)?.[1];
    const length = headers.get("content-length");
    if (headers.get("content-type") !== "application/octet-stream"
        || !/^attachment;/iu.test(disposition) || !filename || filename.length > 255
        || !/^[^/\\\p{Cc}]+\.log$/iu.test(filename)
        || length === null || !/^\d+$/u.test(length) || Number(length) > MAXIMUM_SERVER_LOG_BYTES) {
        throw new Error(invalidMessage);
    }
    const launchAt = headers.get("x-log-launch-at");
    const modifiedAt = headers.get("x-log-modified-at");
    for (const time of [launchAt, modifiedAt]) {
        if (time !== null && (!Number.isFinite(Date.parse(time)) || new Date(time).toISOString() !== time)) throw new Error(invalidMessage);
    }
    return { filename, byteSize: Number(length), ...(launchAt && { launchAt }), ...(modifiedAt && { modifiedAt }) };
}
