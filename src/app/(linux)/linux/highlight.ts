/** Static token colours for the guide's dark code blocks. The spans carry no extra characters. */
export type Token = { kind: string; text: string };

const BASH_KEYWORDS = new Set("if then else elif fi for do done in while until case esac function select return exit break continue declare local export readonly unset shift eval exec source trap wait read getopts time coproc".split(" "));

/** Joins tokens back into the original source. Highlighting must not change a single character. */
export function tokensToText(tokens: Token[]): string {
    return tokens.map((token) => token.text).join("");
}

/** Short class names used in the highlighted HTML. Plain text is left unwrapped. */
const TOKEN_CLASS: Record<string, string | undefined> = {
    comment: "c",
    keyword: "k",
    string: "s",
    number: "n",
    flag: "f",
    key: "y",
    var: "v",
    punct: "p",
    text: undefined,
};

/** Escapes a token so it can sit in HTML without changing the characters copy will read back. */
function escapeHtml(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Turns tokens into compact HTML. Adjacent same-kind runs are already merged by highlight(). */
export function tokensToHtml(tokens: Token[]): string {
    let html = "";
    let painted = false;
    for (const token of tokens) {
        const escaped = escapeHtml(token.text);
        const cls = TOKEN_CLASS[token.kind];
        if (cls) {
            html += `<span class="${cls}">${escaped}</span>`;
            painted = true;
        } else {
            html += escaped;
        }
    }
    // Plain text stays unwrapped inside a mixed listing. A listing with no
    // painted tokens gets one wrapper span so copy still matches the source
    // and highlighted blocks always contain a span.
    return painted || !html ? html : `<span>${html}</span>`;
}

/** Strips highlight markup so tests can check the HTML against the original source. */
export function htmlToText(html: string): string {
    return html
        .replace(/<span(?: class="[a-z]+")?>/g, "")
        .replace(/<\/span>/g, "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}

/** Paints a script with static spans. The language id is a token, never a translated label. */
export function highlight(source: string, language: string): Token[] {
    switch (language) {
        case "json":
            return mergeTokens(scanJson(source));
        case "yaml":
        case "yml":
            return mergeTokens(scanYaml(source));
        case "dockerfile":
            return mergeTokens(scanCode(source, { hash: true, keywords: new Set("from run cmd copy add env arg expose workdir user volume entrypoint healthcheck shell stop signal onbuild maintainer".split(" ")), wordsUpper: true }));
        case "text":
        case "":
            return source ? [{ kind: "text", text: source }] : [];
        case "bash":
        case "sh":
        default:
            return mergeTokens(scanCode(source, { hash: true, keywords: BASH_KEYWORDS }));
    }
}

/** Line count and whether a listing starts collapsed. */
export const COLLAPSE_LINES = 24;

export function planListing(source: string, oneshot?: boolean): { lineCount: number; collapsed: boolean } {
    const lineCount = source.length === 0 ? 0 : source.split("\n").length;
    return { lineCount, collapsed: Boolean(oneshot) || lineCount > COLLAPSE_LINES };
}

/** One span per run of the same colour. Joining the text still yields the original source. */
function mergeTokens(tokens: Token[]): Token[] {
    const merged: Token[] = [];
    for (const token of tokens) {
        const last = merged[merged.length - 1];
        if (last && last.kind === token.kind) last.text += token.text;
        else merged.push({ kind: token.kind, text: token.text });
    }
    return merged;
}

/** Tokenises JSON so strings, keys, and literals keep their colour. */
function scanJson(source: string): Token[] {
    const out: Token[] = [];
    let i = 0;
    while (i < source.length) {
        const ch = source[i];
        if (ch === '"') {
            const end = endOfString(source, i, '"');
            const text = source.slice(i, end);
            const next = source.slice(end).match(/^\s*:/);
            out.push({ kind: next ? "key" : "string", text });
            i = end;
            continue;
        }
        if ("{}[],:".includes(ch)) {
            out.push({ kind: "punct", text: ch });
            i += 1;
            continue;
        }
        if (/[0-9-]/.test(ch) && (ch !== "-" || /[0-9]/.test(source[i + 1] ?? ""))) {
            const match = source.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
            if (match) {
                out.push({ kind: "number", text: match[0] });
                i += match[0].length;
                continue;
            }
        }
        const word = source.slice(i).match(/^(?:true|false|null)/);
        if (word && (i === 0 || !/[A-Za-z0-9_]/.test(source[i - 1]))) {
            out.push({ kind: "keyword", text: word[0] });
            i += word[0].length;
            continue;
        }
        out.push({ kind: "text", text: ch });
        i += 1;
    }
    return out;
}

/** Tokenises YAML, including comments and quoted values. */
function scanYaml(source: string): Token[] {
    const out: Token[] = [];
    const lines = source.split(/(\n)/);
    for (const line of lines) {
        if (line === "\n") {
            out.push({ kind: "text", text: line });
            continue;
        }
        const comment = line.match(/^(\s*)(#.*)$/);
        if (comment) {
            if (comment[1]) out.push({ kind: "text", text: comment[1] });
            out.push({ kind: "comment", text: comment[2] });
            continue;
        }
        const key = line.match(/^(\s*-?\s*)([^:#\n]+?)(\s*)(:)(.*)$/);
        if (key) {
            out.push({ kind: "text", text: key[1] });
            out.push({ kind: "key", text: key[2] });
            if (key[3]) out.push({ kind: "text", text: key[3] });
            out.push({ kind: "punct", text: key[4] });
            out.push(...scanCode(key[5], { hash: true, keywords: new Set(["true", "false", "null", "yes", "no"]) }));
            continue;
        }
        out.push(...scanCode(line, { hash: true, keywords: new Set(["true", "false", "null", "yes", "no"]) }));
    }
    return out;
}

/** Tokenises shell or Dockerfile source with hash comments and the given keywords. */
function scanCode(source: string, options: { hash: boolean; keywords: Set<string>; wordsUpper?: boolean }): Token[] {
    const out: Token[] = [];
    let i = 0;
    while (i < source.length) {
        const ch = source[i];
        if (options.hash && ch === "#" && (i === 0 || /[\s;&|()]/.test(source[i - 1]))) {
            let j = i + 1;
            while (j < source.length && source[j] !== "\n") j += 1;
            out.push({ kind: "comment", text: source.slice(i, j) });
            i = j;
            continue;
        }
        if (ch === "'" || ch === '"') {
            const end = endOfString(source, i, ch);
            out.push({ kind: "string", text: source.slice(i, end) });
            i = end;
            continue;
        }
        if (ch === "$") {
            const match = source.slice(i).match(/^\$(\{[^{}\n]*\}|[A-Za-z_][A-Za-z0-9_]*|[#@*?!$\-0-9])/);
            if (match) {
                out.push({ kind: "var", text: match[0] });
                i += match[0].length;
                continue;
            }
        }
        if (ch === "-" && source[i + 1] === "-" && /[A-Za-z]/.test(source[i + 2] ?? "")) {
            const match = source.slice(i).match(/^--[A-Za-z0-9][A-Za-z0-9-]*/);
            if (match) {
                out.push({ kind: "flag", text: match[0] });
                i += match[0].length;
                continue;
            }
        }
        if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z_]/.test(source[i - 1]))) {
            const match = source.slice(i).match(/^\d[\d._]*/);
            if (match) {
                out.push({ kind: "number", text: match[0] });
                i += match[0].length;
                continue;
            }
        }
        if (/[A-Za-z_]/.test(ch)) {
            let j = i + 1;
            while (j < source.length && /[A-Za-z0-9_-]/.test(source[j])) j += 1;
            const word = source.slice(i, j);
            const lookup = options.wordsUpper ? word.toLowerCase() : word;
            out.push({ kind: options.keywords.has(lookup) ? "keyword" : "text", text: word });
            i = j;
            continue;
        }
        out.push({ kind: "text", text: ch });
        i += 1;
    }
    return out;
}

/** Index just after a quoted string, honouring simple backslash escapes. */
function endOfString(source: string, start: number, quote: string): number {
    let i = start + 1;
    while (i < source.length) {
        if (source[i] === "\\") {
            i += 2;
            continue;
        }
        if (source[i] === quote) return i + 1;
        if (source[i] === "\n" && quote === "'") return i;
        i += 1;
    }
    return source.length;
}
