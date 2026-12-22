// Display names from Auth profile metadata, shared by the website and the Edge Functions. Never use them for authorization.

/** Returns the first value that is a non-blank string, trimmed, or null. */
export function firstNonBlank(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === "string" && value.trim()) return value.trim();
    }
    return null;
}

/** Picks a website account's display name from its Auth user metadata, or null when it has none. */
export function displayNameFrom(metadata: Readonly<Record<string, unknown>>): string | null {
    return firstNonBlank(metadata.display_name, metadata.full_name, metadata.name, metadata.preferred_username, metadata.user_name);
}
