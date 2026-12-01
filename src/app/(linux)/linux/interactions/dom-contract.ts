/** Shared DOM names for guide interactions. Server markup and client modules import this file. */
export const DOM = {
    raw: "data-raw",
    filled: "data-filled",
    loadFailed: "data-load-failed",
    copy: "data-copy",
    term: "data-term",
    collapsed: "data-collapsed",
    wasCollapsed: "data-was-collapsed",
    expand: "data-expand",
    collapse: "data-collapse",
    copied: "data-copied",
    failed: "data-failed",
    label: "data-label",
    fold: ".code-fold",
    copyLive: ".code-copy-live",
    codeBody: ".code-body",
    readyEvent: "linux-guide-ready",
} as const;

export const COPY_RESET_MS = { copied: 1500, failed: 4000 } as const;
