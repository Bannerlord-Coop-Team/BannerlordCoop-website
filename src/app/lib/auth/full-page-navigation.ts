/**
 * Loads path as a new document, so server components render with session cookies the browser just wrote.
 * Never settles: the page unloads, and a pending form stays pending until it does.
 */
export function navigateFullPage(path: string): Promise<never> {
    window.location.assign(path);
    return new Promise(() => {});
}
