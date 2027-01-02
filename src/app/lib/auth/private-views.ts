// Sign-out is a server action. Notify this document and sibling tabs without sending account or server data.
const clearEvent = "clear-private-views";

export function clearPrivateViews() {
    window.dispatchEvent(new Event(clearEvent));
    clearOtherPrivateViews();
}

export function clearOtherPrivateViews() {
    try {
        localStorage.setItem(clearEvent, "1");
        localStorage.removeItem(clearEvent);
    } catch { /* Storage can be disabled. Page and visibility events still invalidate the view. */ }
}

export function onPrivateViewClear(clear: () => void) {
    const storage = (event: StorageEvent) => {
        if (event.key === clearEvent || event.key === null) clear();
    };
    window.addEventListener(clearEvent, clear);
    window.addEventListener("storage", storage);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
        window.removeEventListener(clearEvent, clear);
        window.removeEventListener("storage", storage);
        window.removeEventListener("pagehide", clear);
        window.removeEventListener("pageshow", clear);
        document.removeEventListener("visibilitychange", clear);
    };
}
