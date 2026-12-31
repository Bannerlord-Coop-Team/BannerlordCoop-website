/** A mod ready to upload: its module id, and its folder as the gzipped tar the API takes. */
export type PackedMod = { id: string; archive: Blob; /** Whether the server can run its code; else it only loads its data. */ runsOnServer: boolean };

const BLOCK = 512;
const text = new TextEncoder();

/** Packs a chosen folder, or returns null when it is not the folder of one module. Rejects when a file cannot be read. */
export async function packMod(files: readonly File[]): Promise<PackedMod | null> {
    const paths = files.map((file) => ({ file, path: file.webkitRelativePath }));
    const descriptors = paths.filter(({ file }) => file.name.toLowerCase() === "submodule.xml").sort((a, b) => depth(a.path) - depth(b.path));
    const [descriptor, next] = descriptors;
    if (descriptor === undefined || (next !== undefined && depth(next.path) === depth(descriptor.path))) return null;
    const id = new DOMParser().parseFromString(await descriptor.file.text(), "text/xml").querySelector("Module > Id")?.getAttribute("value");
    if (!id) return null;

    const folder = descriptor.path.slice(0, -descriptor.file.name.length);
    const content = paths.filter(({ path }) => path.startsWith(folder)).map(({ file, path }) => ({ file, path: file === descriptor.file ? "SubModule.xml" : path.slice(folder.length) }));
    // A blob of blobs: the browser reads the files from disk only while it packs them.
    const tar = new Blob([...content.flatMap(({ file, path }) => [pathEntry(path), entry("0", file.size), file, padding(file.size)]), new Uint8Array(2 * BLOCK)]);
    const archive = await new Response(tar.stream().pipeThrough(new CompressionStream("gzip"))).blob();
    const hasCode = content.some(({ path }) => /^bin\/.*\.dll$/iu.test(path));
    return { id, archive, runsOnServer: !hasCode || content.some(({ path }) => /^bin\/(?:Linux64|Win64)_Shipping_Server\/.*\.dll$/iu.test(path)) };
}

/** How many folders a path leads through. */
function depth(path: string): number {
    return path.split("/").length;
}

/** The tar entry that gives the next one its path, of any length and in any script. */
function pathEntry(path: string): BlobPart {
    const field = ` path=${path}\n`;
    const bytes = text.encode(field).length;
    // The record starts with its own length, whose digits count too.
    let length = bytes + String(bytes).length;
    if (String(length).length > String(bytes).length) length += 1;
    const record = text.encode(length + field);
    return new Blob([entry("x", record.length), record, padding(record.length)]);
}

/** A tar header of one kind: `x` for the path of the next file, `0` for a file. */
function entry(kind: "x" | "0", size: number): Uint8Array<ArrayBuffer> {
    const header = new Uint8Array(BLOCK);
    const write = (at: number, value: string) => header.set(text.encode(value), at);
    write(0, "file");
    write(100, "0000644\0" + "0000000\0".repeat(2) + size.toString(8).padStart(11, "0") + "\0" + "0".repeat(11) + "\0" + " ".repeat(8) + kind);
    write(257, "ustar\u000000");
    write(148, header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ");
    return header;
}

/** Fills the last block of a file. */
function padding(size: number): Uint8Array<ArrayBuffer> {
    return new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK);
}
