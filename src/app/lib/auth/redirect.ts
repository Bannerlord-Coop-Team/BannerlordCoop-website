export function getSafeDestination(value: string | null, origin: string) {
    const fallback = new URL("/", origin);
    if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\x00-\x1f\x7f]/u.test(value)) {
        return fallback;
    }

    try {
        const destination = new URL(value, origin);
        const isSameOrigin = destination.origin === origin;
        const isSchemeRelativePath = destination.pathname.startsWith("//");

        return isSameOrigin && !isSchemeRelativePath ? destination : fallback;
    } catch {
        return fallback;
    }
}

/** Returns value as a same-site relative path, or "/" when it could leave this site. */
export function getSafeRelativePath(value: string | null): string {
    // This origin is used only to validate relative paths; the returned path is always relative.
    const destination = getSafeDestination(value, "https://bannerlordcoop.com");
    return `${destination.pathname}${destination.search}${destination.hash}`;
}

/** Builds the /auth/callback URL that OAuth and sign-in emails return to, carrying next. */
export function getAuthCallbackUrl(origin: string, next?: string): string {
    const callback = new URL("/auth/callback", origin);
    if (next) callback.searchParams.set("next", next);
    return callback.toString();
}

/** Reads `next` from the callback URL a sign-in email carries as redirect_to; callers still validate it. */
export function getNextFromEmailRedirect(redirectTo: string | undefined) {
    if (!redirectTo || !URL.canParse(redirectTo)) return undefined;
    return new URL(redirectTo).searchParams.get("next") ?? undefined;
}

/** Builds the /login URL, carrying next when given. */
export function getLoginUrl(next?: string): string {
    if (!next) return "/login";
    return `/login?${new URLSearchParams({ next })}`;
}

/** Copies a page's search parameters into a query, keeping repeated values and dropping missing ones. */
export function toSearchParams(params: Record<string, string | string[] | undefined>): URLSearchParams {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
            query.append(key, item);
        }
    }
    return query;
}

/** Preserves an application destination through login, with query data encoded inside next. */
export function getLoginRedirect(pathname: string, params: Record<string, string | string[] | undefined>) {
    const query = toSearchParams(params);
    const next = getSafeRelativePath(query.size ? `${pathname}?${query}` : pathname);
    return getLoginUrl(next);
}
