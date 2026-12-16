// Minimal reader for the small single-volume ZIP archives GitHub Actions artifacts download as.

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const END_OF_DIRECTORY_SIZE = 22;
const MAXIMUM_COMMENT_SIZE = 0xffff;
const STORED = 0;
const DEFLATED = 8;

/** Returns one entry's uncompressed bytes, or null when the archive has no entry with that exact name. */
export async function readZipEntry(archive: Uint8Array, name: string, maximumBytes: number): Promise<Uint8Array | null> {
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const end = findEndOfDirectory(view);
    const entryCount = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    for (let index = 0; index < entryCount; index += 1) {
        if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== DIRECTORY_ENTRY) throw new Error("ZIP directory is invalid");
        const nameLength = view.getUint16(offset + 28, true);
        const entryName = new TextDecoder().decode(archive.subarray(offset + 46, offset + 46 + nameLength));
        if (entryName === name) return await extract(archive, view, offset, maximumBytes);
        offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    return null;
}

// Scans backwards past any archive comment for the end-of-directory record.
function findEndOfDirectory(view: DataView): number {
    const lowest = Math.max(0, view.byteLength - END_OF_DIRECTORY_SIZE - MAXIMUM_COMMENT_SIZE);
    for (let offset = view.byteLength - END_OF_DIRECTORY_SIZE; offset >= lowest; offset -= 1) {
        if (view.getUint32(offset, true) === END_OF_DIRECTORY) return offset;
    }
    throw new Error("ZIP end of directory is missing");
}

// Inflates one entry using the sizes from its directory record, since Actions artifacts defer them to a data descriptor.
async function extract(archive: Uint8Array, view: DataView, entry: number, maximumBytes: number): Promise<Uint8Array> {
    const method = view.getUint16(entry + 10, true);
    const compressedSize = view.getUint32(entry + 20, true);
    const size = view.getUint32(entry + 24, true);
    const header = view.getUint32(entry + 42, true);
    if (size > maximumBytes) throw new Error("ZIP entry is too large");
    if (header + 30 > view.byteLength || view.getUint32(header, true) !== LOCAL_HEADER) throw new Error("ZIP local header is invalid");
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    if (start + compressedSize > view.byteLength) throw new Error("ZIP entry is truncated");
    const bytes = await decompress(method, archive.subarray(start, start + compressedSize), size);
    if (bytes.byteLength !== size) throw new Error("ZIP entry size does not match its directory record");
    return bytes;
}

// Returns stored data as is and inflates DEFLATE data, stopping once it passes the declared size.
async function decompress(method: number, data: Uint8Array, size: number): Promise<Uint8Array> {
    if (method === STORED) return data;
    if (method !== DEFLATED) throw new Error("ZIP compression method is unsupported");
    const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const output = new Uint8Array(size);
    let length = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
        if (length + part.value.byteLength > size) {
            await reader.cancel();
            throw new Error("ZIP entry size does not match its directory record");
        }
        output.set(part.value, length);
        length += part.value.byteLength;
    }
    return output.subarray(0, length);
}
