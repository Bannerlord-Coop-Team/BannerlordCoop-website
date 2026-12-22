"use client";

import { useTranslations } from "@/app/lib/localization/client";
import { Download, ExternalLink, Server, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Same-origin routes that redirect to the newest public release's archives. */
const directDownloads = [
    { name: "download.direct.mod", detail: "download.direct.modDetail", href: "/download/mod", Icon: Download },
    { name: "download.direct.server", detail: "download.direct.serverDetail", href: "/download/server", Icon: Server },
] as const;

const downloadSources = [
    {
        name: "download.installer.name",
        description: "download.installer.description",
        href: "/nightly",
        recommended: true,
        supporterOnly: true,
    },
    {
        name: "download.steam.name",
        description: "download.steam.description",
        href: "https://steamcommunity.com/sharedfiles/filedetails/?id=3770450698",
    },
    {
        name: "download.nexus.name",
        description: "download.nexus.description",
        href: "https://www.nexusmods.com/mountandblade2bannerlord/mods/11879",
    },
    {
        name: "download.moddb.name",
        description: "download.moddb.description",
        href: "https://www.moddb.com/mods/bannerlord-coop",
    },
] as const;

const triggerVariants = {
    navbar: {
        label: "download.trigger",
        className: "inline-flex min-h-9 items-center gap-1.5 rounded-sm border border-crimson/30 bg-crimson/30 px-2.5 py-1.5 font-label text-sm uppercase leading-none tracking-[0.16em] text-white transition-colors hover:border-crimson-hover hover:bg-crimson-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 focus-visible:ring-offset-background xl:px-3",
        iconClassName: "size-3.5",
    },
    section: {
        label: "download.sectionTrigger",
        className: "inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-sm border border-crimson/30 bg-crimson/30 px-6 py-3 font-label text-sm font-semibold uppercase tracking-[0.14em] text-white transition-colors duration-300 hover:border-crimson-hover hover:bg-crimson-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-13 sm:w-auto sm:px-7 sm:py-3.5 sm:tracking-[0.16em]",
        iconClassName: "size-4",
    },
    hero: {
        label: "download.trigger",
        className: "inline-flex min-h-14 cursor-pointer items-center gap-3 rounded-sm border border-crimson/40 bg-crimson/40 px-6 py-2 text-left font-label text-sm font-semibold uppercase tracking-[0.14em] text-foreground transition-colors duration-300 hover:border-crimson-hover hover:bg-crimson-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:px-7 sm:tracking-[0.16em]",
        iconClassName: "size-4.5",
    },
} as const;

type DownloadModalProps = {
    trigger?: keyof typeof triggerVariants;
    /** Optional subtitle under the trigger label, already localized by the caller. */
    detail?: string;
    /** URL hash that opens this modal. Give it to one instance per page so only one dialog opens. */
    openOnHash?: string;
}

/** Removes the hash that opened the modal so a reload stays closed and the same link can open it again. */
function clearHash(hash: string | undefined) {
    if (hash === undefined || window.location.hash !== hash) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

/** Presents common download messages even when opened by Navbar outside the home route. */
export function DownloadModal({trigger = "section", detail, openOnHash} : DownloadModalProps) {
    const { t } = useTranslations("common");
    const [isOpen, setIsOpen] = useState(false);
    const dialogRef = useRef<HTMLDivElement>(null);
    const openButtonRef = useRef<HTMLButtonElement>(null);
    const closeButtonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (openOnHash === undefined) return;
        // Opens the modal for a shared link, both on page load and on a same-page hash change.
        function followHash() {
            if (window.location.hash === openOnHash) setIsOpen(true);
        }
        followHash();
        window.addEventListener("hashchange", followHash);
        return () => window.removeEventListener("hashchange", followHash);
    }, [openOnHash]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const previousOverflow = document.body.style.overflow;
        const openButton = openButtonRef.current;
        document.body.style.overflow = "hidden";
        closeButtonRef.current?.focus();

        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                setIsOpen(false);
                clearHash(openOnHash);
                return;
            }

            if (event.key !== "Tab" || !dialogRef.current) {
                return;
            }

            const focusableElements = dialogRef.current.querySelectorAll<HTMLElement>(
                'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
            );
            const firstElement = focusableElements[0];
            const lastElement = focusableElements[focusableElements.length - 1];

            if (event.shiftKey && document.activeElement === firstElement) {
                event.preventDefault();
                lastElement?.focus();
            } else if (!event.shiftKey && document.activeElement === lastElement) {
                event.preventDefault();
                firstElement?.focus();
            }
        }

        document.addEventListener("keydown", handleKeyDown);

        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", handleKeyDown);
            openButton?.focus();
        };
    }, [isOpen, openOnHash]);

    /** Closes the modal from its close button or backdrop. */
    function closeModal() {
        setIsOpen(false);
        clearHash(openOnHash);
    }

    const variant = triggerVariants[trigger];

    return (
        <>
            <button
                ref={openButtonRef}
                type="button"
                aria-haspopup="dialog"
                onClick={() => setIsOpen(true)}
                className={variant.className}>

                <Download aria-hidden="true" className={`${variant.iconClassName} shrink-0`} strokeWidth={1.75}/>
                {detail === undefined ? t(variant.label) : (
                    <span className="flex flex-col leading-tight">
                        {t(variant.label)}
                        <span className="mt-0.5 font-sans text-xs font-normal normal-case tracking-normal text-foreground-muted">{detail}</span>
                    </span>
                )}
            </button>

            {isOpen && createPortal(
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
                    onMouseDown={(event) => {
                        if (event.currentTarget === event.target) {
                            closeModal();
                        }
                    }}
                >
                    <div
                        id="download-modal"
                        ref={dialogRef}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="download-modal-heading"
                        aria-describedby="download-modal-description"
                        className="relative max-h-[calc(100svh-1.5rem)] w-full max-w-2xl overflow-y-auto rounded-sm border border-white/10 bg-surface-raised shadow-2xl sm:max-h-[calc(100svh-3rem)]"
                    >
                        <div
                            aria-hidden="true"
                            className="absolute inset-x-0 top-0 h-px bg-gold/60"
                        />
                        <div
                            aria-hidden="true"
                            className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(170,151,96,0.08),transparent_45%)]"
                        />

                        <div className="relative p-5 sm:p-9">
                            <button
                                ref={closeButtonRef}
                                type="button"
                                onClick={closeModal}
                                className="absolute top-4 right-4 flex size-10 cursor-pointer items-center justify-center rounded-sm border border-white/15 text-foreground-muted transition-colors duration-300 hover:border-gold/50 hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised sm:top-5 sm:right-5"
                                aria-label={t("download.close")}
                            >
                                <X aria-hidden="true" className="size-5" />
                            </button>

                            <p className="pr-12 font-label text-xs font-semibold uppercase tracking-[0.16em] text-gold sm:pr-14 sm:tracking-[0.2em]">
                                {t("download.options")}
                            </p>
                            <h3
                                id="download-modal-heading"
                                className="mt-3 pr-12 font-display text-3xl font-semibold uppercase leading-none text-foreground min-[380px]:text-4xl sm:pr-14 sm:text-5xl"
                            >
                                {t("download.heading")}
                            </h3>
                            <p
                                id="download-modal-description"
                                className="mt-4 max-w-xl font-sans text-sm leading-6 text-foreground-muted sm:text-base"
                            >
                                {t("download.description")}
                            </p>

                            <div className="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-2">
                                {directDownloads.map(({ name, detail, href, Icon }) => (
                                    <a
                                        key={name}
                                        href={href}
                                        className="group flex min-h-16 items-center gap-3 rounded-sm border border-crimson/40 bg-crimson/30 px-5 py-3 text-left transition-colors duration-300 hover:border-crimson-hover hover:bg-crimson-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
                                    >
                                        <Icon aria-hidden="true" className="size-5 shrink-0 text-white" strokeWidth={1.75} />
                                        <span className="flex flex-col leading-tight">
                                            <span className="font-label text-sm font-semibold uppercase tracking-[0.14em] text-white">{t(name)}</span>
                                            <span className="mt-1 font-sans text-xs text-foreground-muted group-hover:text-white/80">{t(detail)}</span>
                                        </span>
                                    </a>
                                ))}
                            </div>

                            <div aria-hidden="true" className="my-6 flex items-center gap-4 sm:my-8">
                                <span className="h-px flex-1 bg-white/10" />
                                <span className="font-label text-xs font-semibold uppercase tracking-[0.2em] text-foreground-dim">{t("download.or")}</span>
                                <span className="h-px flex-1 bg-white/10" />
                            </div>

                            <div className="grid gap-3">
                                {downloadSources.map((source) => <DownloadSourceCard key={source.name} source={source} />)}
                            </div>
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}

/** Renders one store or installer entry as an external link card. */
function DownloadSourceCard({ source }: { source: (typeof downloadSources)[number] }) {
    const { t } = useTranslations("common");
    return (
        <a
            href={source.href}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-start justify-between gap-3 rounded-sm border border-white/10 bg-background/60 p-4 text-left transition-colors duration-300 hover:border-gold/50 hover:bg-white/2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised sm:items-center sm:gap-6 sm:p-6"
        >
            <span>
                <span className="flex flex-wrap items-center gap-2 sm:gap-3">
                    <span className="font-display text-xl font-semibold text-foreground transition-colors duration-300 group-hover:text-gold sm:text-2xl">
                        {t(source.name)}
                    </span>
                    {"recommended" in source && source.recommended && (
                        <span className="rounded-sm border border-crimson/60 px-2 py-1 font-label text-[0.65rem] font-semibold uppercase tracking-widest text-crimson-hover sm:text-xs sm:tracking-[0.12em]">
                            {t("download.recommended")}
                        </span>
                    )}
                    {"supporterOnly" in source && source.supporterOnly && (
                        <span className="rounded-sm border border-[#ff8181]/60 px-2 py-1 font-label text-[0.65rem] font-semibold uppercase tracking-widest text-[#ff8181] sm:text-xs sm:tracking-[0.12em]">
                            {t("download.supporterOnly")}
                        </span>
                    )}
                </span>
                <span className="mt-2 block font-sans text-sm leading-5 text-foreground-muted">
                    {t(source.description)}
                </span>
            </span>
            <ExternalLink
                aria-hidden="true"
                className="size-5 shrink-0 text-foreground-dim transition-colors duration-300 group-hover:text-gold"
            />
        </a>
    );
}
