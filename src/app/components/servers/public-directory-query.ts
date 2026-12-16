export const directorySorts = ["default", "name", "players", "release", "password"] as const;
type DirectorySort = typeof directorySorts[number];
type DirectoryRelease = "all" | "stable" | "nightly";
export type PublicDirectoryQuery = {
    q: string;
    sort: DirectorySort;
    release: DirectoryRelease;
    open: boolean;
    active: boolean;
};

export function parsePublicDirectoryQuery(params: Record<string, unknown>): PublicDirectoryQuery {
    return {
        q: typeof params.q === "string" ? params.q.slice(0, 200) : "",
        sort: directorySorts.find(sort => sort === params.sort) ?? "default",
        release: params.release === "stable" || params.release === "nightly" ? params.release : "all",
        open: params.open === "1",
        active: params.active === "1",
    };
}

export function replacePublicDirectoryQuery(query: PublicDirectoryQuery) {
    const url = new URL(window.location.href);
    const params = {
        q: query.q.trim(),
        sort: query.sort === "default" ? "" : query.sort,
        release: query.release === "all" ? "" : query.release,
        open: query.open ? "1" : "",
        active: query.active ? "1" : "",
    };
    for (const [key, value] of Object.entries(params)) {
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}
