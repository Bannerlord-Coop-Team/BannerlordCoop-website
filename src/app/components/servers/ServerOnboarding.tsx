"use client";

import { useTranslations } from "@/app/lib/localization/client";
import { MembershipNextStep } from "./MembershipNextStep";
import { discordSupportSlots } from "@/app/components/ui/DiscordSupportLink";
import type { ServerVisibility } from "../../../../supabase/functions/_shared/server-visibility-contract";
import type { WebsiteOnboardingSummary } from "@/app/lib/hosting/membership-onboarding";
import { ArrowRight, CircleHelp, LoaderCircle, Server, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { readRegionRequestAvailability, submitServerOnboarding } from "@/app/servers/onboarding-actions";
import { clearOnboardingIntent, onboardingIntentKey, readOnboardingIntent, storeOnboardingIntent } from "@/app/servers/onboarding-intent";
import { normalizeOnboardingName, type OnboardingReleaseChannel, type OnboardingIntent, type OnboardingResult, type OnboardingSummary as Summary } from "../../../../supabase/functions/_shared/server-onboarding-contract";
import { HOSTING_CONTINENTS, HOSTING_REGIONS, type HostingContinent, type HostingRegionDefinition } from "../../../../supabase/functions/_shared/hosting-regions";
import { localizedContinentLabel, localizedRegionLabel } from "@/app/lib/hosting/region-labels";
import { NIGHTLY_INSTALLER_GUIDE_URL } from "@/app/lib/nightly/links";
import { tabKeyStep } from "@/app/lib/tab-navigation";
import { useModalDialog } from "@/app/lib/use-modal-dialog";

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface";
const primaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-sm bg-gold px-5 py-3 font-label text-sm font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-[#c3b07b] disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
const secondaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-sm border border-white/15 px-4 py-2 text-sm text-foreground-muted hover:border-gold/50 hover:text-foreground disabled:opacity-60 ${focusRing}`;
const labelStyle = "font-label text-xs font-semibold uppercase tracking-[0.16em] text-gold";
const REFRESH_FEEDBACK_MIN_MS = 300;
const releaseChannelInfo = {
    stable: "Released to Steam every 1–4 weeks.",
    nightly: "Released every night to supporters and testers.",
} as const;

type OnboardingSummary = Summary & { supportsServerAccess?: boolean };

type Props = {
    impersonating?: boolean; userId: string; summary: OnboardingSummary | null; websiteSummary?: WebsiteOnboardingSummary;
    // The website region catalog that supplies each offered region's continent; the real catalog unless injected.
    catalog?: readonly HostingRegionDefinition[];
};
/** Keys request recovery to the verified account without changing retained intent ownership. */
export function ServerOnboarding(props: Props) {
    return <OnboardingSession key={props.userId} {...props} />;
}
/** Presents localized setup and recovery guidance around the existing request state machine. */
function OnboardingSession({ impersonating, userId, summary, websiteSummary, catalog = HOSTING_REGIONS }: Props) {
    const { t, number } = useTranslations("servers");
    const { t: shared } = useTranslations("server-common");
    const router = useRouter();
    const key = onboardingIntentKey(userId);
    const [ready, setReady] = useState(false);
    const [storageError, setStorageError] = useState(false);
    const [intent, setIntent] = useState<OnboardingIntent | null>(null);
    const intentRef = useRef<OnboardingIntent | null>(null);
    const inFlight = useRef(false);
    const completionAuthority = useRef<object | null>(null);
    const [pending, setPending] = useState(false);
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);
    const [message, setMessage] = useState("");
    const [result, setResult] = useState<OnboardingResult | null>(null);
    const [receiptEmail, setReceiptEmail] = useState(false);
    const [staleSnapshot, setStaleSnapshot] = useState<OnboardingSummary | null>(null);
    const directorySnapshot = useRef(summary);
    useEffect(() => { directorySnapshot.current = summary; }, [summary]);
    // The receipt uses only a read started after the region save was confirmed.
    const [postRequestAvailability, setPostRequestAvailability] = useState<{ summary: OnboardingSummary | null; pending: boolean } | null>(null);
    const availabilityGeneration = useRef(0);
    // Set when the retained intent's last dispatch ended without a definite outcome.
    const [dispatchUnconfirmed, setDispatchUnconfirmed] = useState(false);
    const fallbackRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        // Each effect lifetime owns its completions, including StrictMode's repeated setup.
        completionAuthority.current = {};
        const timer = window.setTimeout(() => {
            try {
                const retained = readOnboardingIntent(window.sessionStorage, key);
                intentRef.current = retained;
                setIntent(retained);
                setReady(true);
            } catch { setStorageError(true); }
        }, 0);
        return () => {
            completionAuthority.current = null;
            window.clearTimeout(timer);
        };
    }, [key]);

    const websiteEligible = !websiteSummary || websiteSummary.status === "eligible";
    const postSaveSummary = postRequestAvailability?.summary;
    const receiptSummary = websiteEligible && postSaveSummary?.eligibility.eligible && postSaveSummary.unavailableReason === null
        ? postSaveSummary : null;
    const directorySummary = websiteEligible && summary !== staleSnapshot && !postRequestAvailability?.pending ? summary : null;
    const setupSummary = receiptSummary ?? directorySummary;
    const offerAccess = !impersonating && setupSummary?.supportsServerAccess === true;
    const canOffer = setupSummary !== null && setupSummary.eligibility.eligible && setupSummary.unavailableReason === null;
    const offerReceiptRefresh = postRequestAvailability !== null && receiptSummary === null;
    const busy = !ready || storageError || pending;
    function openSetup(region = offeredRegions(setupSummary, catalog)[0] ?? null) {
        setSelected(region);
        setResult(null);
        setMessage("");
        setOpen(true);
    }
    function openAlternative(region: string) {
        if (!busy && intentRef.current === null && receiptSummary?.regions.some(entry => entry.region === region && entry.available)) {
            openSetup(region);
        }
    }

    async function refreshAfterRegionRequest() {
        const authority = completionAuthority.current;
        const generation = ++availabilityGeneration.current;
        setPostRequestAvailability({ summary: null, pending: true });
        const fresh = await readRegionRequestAvailability(userId).catch(() => null);
        if (completionAuthority.current === authority && availabilityGeneration.current === generation) {
            setPostRequestAvailability({ summary: fresh, pending: false });
        }
    }

    function refreshAvailability() {
        if (postRequestAvailability !== null && !postRequestAvailability.pending) {
            void refreshAfterRegionRequest();
        }
        router.refresh();
    }

    /** Submits or replays an exact persisted intent only for the active session. */
    async function dispatch(candidate: OnboardingIntent, newRegionRequest = false) {
        const authority = completionAuthority.current;
        if (!authority || inFlight.current || !ready || storageError) return;
        if (candidate.action === "create-server" && candidate.access === "public"
            && !window.confirm(shared("access.confirm"))) return;
        const replayingCreate = candidate.action === "create-server" && intentRef.current !== null;
        inFlight.current = true;
        try {
            // Write before any dispatch; retries ignore current eligibility/capacity/list state.
            storeOnboardingIntent(window.sessionStorage, key, candidate);
            intentRef.current = candidate;
            setIntent(candidate);
        } catch {
            setStorageError(true);
            inFlight.current = false;
            return;
        }
        setPending(true);
        setMessage("");
        setDispatchUnconfirmed(false);
        try {
            const response = await submitServerOnboarding(candidate, userId);
            // Unmounted sessions leave even identical retained intents for the new session to replay.
            if (completionAuthority.current !== authority) return;
            // A rollback can reject a retry before looking up the original creation receipt.
            if (replayingCreate && !response.ok && !response.retrySameRequest) {
                setMessage(t("onboarding.unconfirmed"));
                return;
            }
            setDispatchUnconfirmed(!response.ok && response.retrySameRequest);
            if (response.ok || !response.retrySameRequest) {
                try { clearOnboardingIntent(window.sessionStorage, key, candidate); }
                catch { setStorageError(true); }
                intentRef.current = null;
                setIntent(null);
                if (response.ok || !response.editAccess) setStaleSnapshot(directorySnapshot.current);
                availabilityGeneration.current++;
                if (response.ok && response.result.action === "request-region") void refreshAfterRegionRequest();
                else setPostRequestAvailability(null);
                router.refresh();
            }
            if (response.ok) {
                setReceiptEmail(newRegionRequest && response.result.action === "request-region"
                    && response.result.requesterEmailStored === true && response.result.request.requestId === candidate.requestId);
                setResult(response.result);
            }
            else setMessage(response.message);
        } catch {
            if (completionAuthority.current === authority) {
                setDispatchUnconfirmed(true);
                setMessage(t("onboarding.unconfirmed"));
            }
        } finally {
            if (completionAuthority.current === authority) {
                inFlight.current = false;
                setPending(false);
            }
        }
    }
    /** Creates a request only for an available region and unused authorized allocation. */
    function createCandidate(displayName: string, region: string, releaseChannel: OnboardingReleaseChannel, access: ServerVisibility) {
        if (!canOffer || busy || intentRef.current !== null || inFlight.current) return;
        const entry = setupSummary.regions.find((entry) => entry.region === region);
        if (!entry?.available) return;
        try {
            const requestId = crypto.randomUUID();
            void dispatch({ action: "create-server", displayName, region, releaseChannel, requestId, ...(offerAccess && access === "public" ? { access } : {}) });
        } catch { setStorageError(true); }
    }
    /** Records demand for a full region the account has not already requested. */
    function requestCandidate(region: string) {
        if (!canOffer || busy || intentRef.current !== null || inFlight.current) return;
        const entry = setupSummary.regions.find((entry) => entry.region === region);
        if (!entry || entry.available || entry.request !== null) return;
        try {
            void dispatch({ action: "request-region", region, requestId: crypto.randomUUID() }, true);
        } catch { setStorageError(true); }
    }
    /** Releases a retained intent for a region no longer offered, once the owner chooses to. */
    function discardIntent() {
        const current = intentRef.current;
        if (!current || inFlight.current || !ready || storageError) return;
        try { clearOnboardingIntent(window.sessionStorage, key, current); }
        catch { setStorageError(true); return; }
        intentRef.current = null;
        setIntent(null);
        setMessage("");
        setDispatchUnconfirmed(false);
    }
    // Only a region request can be discarded. An unconfirmed create may already have allocated a server.
    const intentUnoffered = intent?.action === "request-region" && summary !== null && !offeredRegions(summary, catalog).some((region) => region === intent.region);
    const canDiscard = intentUnoffered && dispatchUnconfirmed;
    const recovery = <>
        {storageError && <p role="alert" className="mt-4 text-sm text-red-200">{t("onboarding.storageError")}</p>}
        {intent && <div className="mt-4 border border-gold/30 bg-surface p-4 text-sm">
            <p>{intent.action === "create-server" ? t("onboarding.pendingServer", { name: intent.displayName, region: localizedRegionLabel(t, intent.region) }) : t("onboarding.pendingRegion", { region: localizedRegionLabel(t, intent.region) })}</p>
            {intent.action === "create-server" && intent.access && <p>{shared(`access.${intent.access}`)} · {shared(`access.${intent.access}Help`)}</p>}
            <p className="mt-2 text-foreground-muted">{t("onboarding.recoveryHint")}</p>
            {intentUnoffered && <p className="mt-2 text-amber-200">{t("onboarding.unofferedPending", { region: localizedRegionLabel(t, intent.region) })}</p>}
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button type="button" disabled={busy} onClick={() => { if (intentRef.current) void dispatch(intentRef.current); }} className={secondaryButton}>{pending ? t("onboarding.confirming") : t("onboarding.retry")}</button>
                {intent.action === "create-server" && !pending && <a href="#my-servers" className={secondaryButton}
                    onClick={() => { setOpen(false); router.refresh(); }}>{t("page.myHeading")}</a>}
                {canDiscard && <button type="button" disabled={busy} onClick={discardIntent} className={secondaryButton}>{t("onboarding.discardPending")}</button>}
            </div>
        </div>}
        {message && <p role="status" className="mt-4 text-sm text-gold">{message}</p>}
    </>;
    return <div ref={fallbackRef} tabIndex={-1} className="outline-none">
        {(intent || result) && !canOffer ? null : canOffer ? <section aria-labelledby="available-server-heading" className="relative mt-7 overflow-hidden rounded-sm border border-gold/40 bg-[radial-gradient(ellipse_at_top_right,rgba(170,151,96,0.18),transparent_65%)] p-5 sm:p-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-4 sm:gap-5">
                    <div className="hidden size-14 shrink-0 items-center justify-center rounded-sm border border-gold/30 bg-gold/10 sm:flex"><Server aria-hidden="true" className="size-7 text-gold" strokeWidth={1.4} /></div>
                    <div><p className={labelStyle}>{t("onboarding.quotaLabel")}</p>
                        <h2 id="available-server-heading" className="mt-2 font-display text-3xl font-semibold sm:text-4xl">{t("onboarding.availableTitle")}</h2>
                        <p className="mt-2 max-w-xl text-sm leading-6 text-foreground-muted">{t("onboarding.availableHint")}</p>
                        <p className="mt-4 flex items-center gap-2 text-xs text-gold"><ShieldCheck aria-hidden="true" className="size-4" />{t("onboarding.unused", { count: setupSummary.eligibility.remaining, countLabel: number(setupSummary.eligibility.remaining) })}</p>
                    </div>
                </div>
                <button type="button" disabled={busy || intent !== null} onClick={() => openSetup()} className={`${primaryButton} shrink-0`}>{t("onboarding.setup")} <ArrowRight aria-hidden="true" className="size-4" /></button>
            </div>
        </section> : websiteSummary ? (ready && !storageError ? <MembershipNextStep summary={staleSnapshot !== null && summary === staleSnapshot ? { ...websiteSummary, status: "unavailable", nextAction: "retry_status" } : websiteSummary} /> : <p role="status" className="mt-7 text-sm">{t("onboarding.checking")}</p>) : <div role="status" className="mt-7 border border-white/10 bg-surface px-5 py-4 text-sm text-foreground-muted">
            {summary === null || summary.unavailableReason !== null || summary === staleSnapshot
                ? t("onboarding.unavailable")
                : summary.eligibility.reason === "quota_exhausted" ? t("onboarding.quotaUsed") : t("onboarding.noQuota")}
        </div>}
        {!open && recovery}
        {!open && result && <div className="mt-5 border border-gold/30 bg-surface p-5">
            <OnboardingReceipt result={result} receiptEmail={receiptEmail} />
            {result.action === "request-region" && <RegionAlternative region={result.request.region} summary={receiptSummary} catalog={catalog}
                onChoose={openAlternative} disabled={busy || intent !== null || postRequestAvailability?.pending === true}
                onRefresh={offerReceiptRefresh ? refreshAvailability : undefined} />}
        </div>}
        {open && <SetupDialog offerAccess={offerAccess} summary={setupSummary} catalog={catalog} canOffer={canOffer} disabled={busy || intent !== null} pending={pending} result={result} receiptEmail={receiptEmail} recovery={recovery}
            selected={selected} onSelect={setSelected} onContinue={() => setResult(null)} onSubmit={createCandidate} onRequest={requestCandidate}
            onDismiss={() => setOpen(false)} onRefresh={refreshAvailability} receiptAvailabilityPending={postRequestAvailability?.pending === true}
            offerReceiptRefresh={offerReceiptRefresh} fallbackFocus={() => fallbackRef.current?.focus()} />}
    </div>;
}

/** Explains the immutable creation receipt without presenting it as live server state. */
function OnboardingReceipt({ result, receiptEmail }: { result: OnboardingResult; receiptEmail: boolean }) {
    const { t } = useTranslations("servers");
    return <div role="status">
        <h3 className="font-display text-2xl font-semibold">{result.action === "create-server" ? t("onboarding.assigned") : t("onboarding.regionConfirmed")}</h3>
        {result.action === "create-server" ? <>
            <p className="mt-3 break-words text-sm leading-6">{t("onboarding.receipt", { name: result.displayName, region: localizedRegionLabel(t, result.region) })}</p>
            <p className="mt-3 text-sm text-foreground-muted">{t("onboarding.receiptSetup", { release: t(result.releaseChannel === "nightly" ? "release.nightly" : "release.stable") })}</p>
            <Link href={`/servers/${encodeURIComponent(result.serverId)}`} className={`${primaryButton} mt-5`}>{t("onboarding.manage")} <ArrowRight aria-hidden="true" className="size-4" /></Link>
        </> : <p className="mt-3 text-sm leading-6"><RegionRequestMessage region={result.request.region} email={receiptEmail} /></p>}
    </div>;
}

function RegionRequestMessage({ region, email = false }: { region: string; email?: boolean }) {
    const { t, rich } = useTranslations("servers");
    const params = { region: localizedRegionLabel(t, region) };
    if (email) return t("onboarding.regionReceipt", params);
    return <>{t("onboarding.regionSaved", params)}{" "}{rich("onboarding.regionRequestSupport", discordSupportSlots(t))}</>;
}
/** One continent tab and the offered regions it contains. */
type ContinentTab = { id: HostingContinent; regions: string[] };

/** Stored-catalog keys the website catalog knows, in stored order; only these have a continent and translation. */
function offeredRegions(summary: OnboardingSummary | null, catalog: readonly HostingRegionDefinition[]): string[] {
    return (summary?.regions ?? []).map((entry) => entry.region).filter((region) => catalog.some((entry) => entry.key === region));
}

/** Haversine of the central angle, which ranks distances without converting to kilometers. */
function geographicDistance(from: HostingRegionDefinition["coordinates"], to: HostingRegionDefinition["coordinates"]): number {
    const radians = Math.PI / 180;
    const latitude = (to[0] - from[0]) * radians;
    const longitude = (to[1] - from[1]) * radians;
    return Math.sin(latitude / 2) ** 2
        + Math.cos(from[0] * radians) * Math.cos(to[0] * radians) * Math.sin(longitude / 2) ** 2;
}

function RegionAlternative({ region, summary, catalog, onChoose, disabled, onRefresh }: {
    region: string; summary: OnboardingSummary | null; catalog: readonly HostingRegionDefinition[];
    onChoose: (region: string) => void; disabled: boolean; onRefresh?: () => void;
}) {
    const { t } = useTranslations("servers");
    if (onRefresh) return <button type="button" disabled={disabled} onClick={onRefresh} className={`${secondaryButton} mt-3`}>{t("onboarding.refresh")}</button>;
    const requested = catalog.find(({ key }) => key === region);
    if (!requested || !summary?.eligibility.eligible || summary.unavailableReason !== null) return null;
    const available = new Set(summary.regions.filter((entry) => entry.available).map((entry) => entry.region));
    const [closest] = catalog.filter(({ key }) => key !== region && available.has(key))
        .map(({ key, coordinates }) => ({ key, distance: geographicDistance(requested.coordinates, coordinates) }))
        .sort((left, right) => left.distance - right.distance);

    return <div className="mt-3">
        <p className="text-sm text-foreground-muted">{t(closest ? "onboarding.alternativeRegion" : "onboarding.noAlternativeRegion")}</p>
        {closest && <button type="button" disabled={disabled} onClick={() => onChoose(closest.key)} className={`${secondaryButton} mt-2`}>
            {t("onboarding.chooseRegion", { region: localizedRegionLabel(t, closest.key) })}
        </button>}
    </div>;
}

/** Groups offered regions into every continent tab; a tab without regions shows "coming soon". */
function continentTabs(summary: OnboardingSummary | null, catalog: readonly HostingRegionDefinition[]): ContinentTab[] {
    const continents = new Map(catalog.map((entry) => [entry.key, entry.continent]));
    const offered = offeredRegions(summary, catalog);
    return HOSTING_CONTINENTS.map((id) => ({ id, regions: offered.filter((region) => continents.get(region) === id) }));
}
/** The tab showing the selected region, else the first tab with regions, else the first tab. */
function activeContinent(continents: readonly ContinentTab[], selected: string | null): number {
    const selectedIndex = continents.findIndex((tab) => tab.regions.some((region) => region === selected));
    if (selectedIndex >= 0) return selectedIndex;
    const firstEnabled = continents.findIndex((tab) => tab.regions.length > 0);
    if (firstEnabled >= 0) return firstEnabled;
    return 0;
}

/** Collects validated server details while preserving native dialog focus and submission rules. */
function SetupDialog({ offerAccess, summary, catalog, canOffer, disabled, pending, result, receiptEmail, recovery, selected, onSelect, onContinue, onSubmit, onRequest, onDismiss, onRefresh, receiptAvailabilityPending, offerReceiptRefresh, fallbackFocus }: {
    offerAccess: boolean; summary: OnboardingSummary | null; catalog: readonly HostingRegionDefinition[]; canOffer: boolean; disabled: boolean; pending: boolean; result: OnboardingResult | null; receiptEmail: boolean; recovery: ReactNode;
    selected: string | null; onSelect: (region: string) => void; onContinue: () => void;
    receiptAvailabilityPending: boolean; offerReceiptRefresh: boolean;
    onSubmit: (name: string, region: string, releaseChannel: OnboardingReleaseChannel, access: ServerVisibility) => void; onRequest: (region: string) => void; onDismiss: () => void; onRefresh: () => void; fallbackFocus: () => void;
}) {
    const { t } = useTranslations("servers");
    const dialogRef = useRef<HTMLDialogElement>(null);
    const nameRef = useRef<HTMLInputElement>(null);
    const resultRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const focusAlternative = useRef(false);
    const [name, setName] = useState("");
    const { t: shared } = useTranslations("server-common");
    const [access, setAccess] = useState<ServerVisibility>("private");
    const [releaseChannel, setReleaseChannel] = useState<OnboardingReleaseChannel>("stable");
    const [error, setError] = useState("");
    const [isRefreshing, startRefresh] = useTransition();
    const [refreshRequested, setRefreshRequested] = useState(false);
    const continents = continentTabs(summary, catalog);
    const enabledContinents = continents.flatMap((tab, index) => tab.regions.length ? [index] : []);
    const continent = activeContinent(continents, selected);
    // Selection only ever holds an offered key, so the entry is always one the website catalog knows.
    const entry = summary?.regions.find((entry) => entry.region === selected);
    const refreshBusy = isRefreshing || refreshRequested;
    const [replacement, setReplacement] = useState<string | null>(null);
    // An outstanding request for any other region, including one no longer offered, is replaced on request.
    const priorRequest = summary?.regions.find((region) => region.request !== null && region.region !== selected)?.request
        ?? summary?.otherRequests[0] ?? null;
    useModalDialog(dialogRef, nameRef, fallbackFocus);
    useEffect(() => {
        if (result) resultRef.current?.focus();
        else if (pending) closeRef.current?.focus();
        else if (focusAlternative.current) {
            focusAlternative.current = false;
            const selection = dialogRef.current?.querySelector<HTMLInputElement>('input[name="region"]:checked:not(:disabled)');
            (selection ?? closeRef.current)?.focus();
        }
    }, [result, pending, selected]);
    useEffect(() => {
        if (!refreshRequested || isRefreshing) return;
        const timer = window.setTimeout(() => setRefreshRequested(false), REFRESH_FEEDBACK_MIN_MS);
        return () => window.clearTimeout(timer);
    }, [isRefreshing, refreshRequested]);
    function selectRegion(region: string) {
        onSelect(region);
        setReplacement(null);
        setError("");
    }
    function chooseAlternative(region: string) {
        if (!canOffer || disabled || refreshBusy || !summary?.regions.some(entry => entry.region === region && entry.available)) return;
        focusAlternative.current = true;
        selectRegion(region);
        if (result) onContinue();
    }
    function refreshAvailability() {
        setRefreshRequested(true);
        startRefresh(onRefresh);
    }
    /** Requests a full region, or validates the name before forwarding a create. */
    function submit(event: FormEvent) {
        event.preventDefault();
        if (!canOffer || disabled || !entry || (!entry.available && entry.request !== null)) return;
        if (!entry.available) {
            if (priorRequest) {
                setReplacement(priorRequest.region);
                return;
            }
            onRequest(entry.region);
            return;
        }
        const normalized = normalizeOnboardingName(name);
        if (normalized === null) {
            setError(t("onboarding.invalidName"));
            nameRef.current?.focus();
            return;
        }
        setError("");
        setName(normalized);
        onSubmit(normalized, entry.region, releaseChannel, access);
    }
    return <dialog ref={dialogRef} aria-labelledby="server-setup-title" aria-describedby="server-setup-description"
        onCancel={(event) => { event.preventDefault(); onDismiss(); }}
        onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), a[href], [tabindex="0"]')].filter((element) => !element.matches(":disabled"));
            const first = controls[0]; const last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-sm border border-gold/35 bg-surface-raised p-0 text-foreground shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm">
        <div className="border-t-2 border-gold p-5 sm:p-8">
            <div className="flex items-start justify-between gap-3"><div><p className={labelStyle}>{t("onboarding.dialogEyebrow")}</p><h2 id="server-setup-title" className="mt-2 font-display text-3xl font-semibold sm:text-4xl">{t("onboarding.dialogTitle")}</h2></div>
                <button ref={closeRef} type="button" aria-label={t("onboarding.closeLabel")} onClick={onDismiss} className={`${secondaryButton} size-11 shrink-0 px-0`}><X aria-hidden="true" className="size-5" /></button></div>
            <p id="server-setup-description" className="mt-3 text-sm leading-6 text-foreground-muted">{t("onboarding.dialogHint")}</p>
            {result ? <div ref={resultRef} tabIndex={-1} className="mt-6 outline-none">
                <OnboardingReceipt result={result} receiptEmail={receiptEmail} />
                {result.action === "request-region" && <RegionAlternative region={result.request.region} summary={canOffer ? summary : null} catalog={catalog}
                    onChoose={chooseAlternative} disabled={disabled || refreshBusy || receiptAvailabilityPending}
                    onRefresh={offerReceiptRefresh ? refreshAvailability : undefined} />}
                <button type="button" onClick={onDismiss} className={`${secondaryButton} mt-5`}>{t("onboarding.done")}</button>
            </div> : <form noValidate onSubmit={submit} className="mt-6">
                <fieldset disabled={disabled || !canOffer}>
                    <legend className="sr-only">{t("onboarding.details")}</legend>
                    <ol className="space-y-4">
                        <li className="rounded-sm border border-white/10 bg-background/30 p-4">
                            <div className="flex items-start gap-3"><span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-bold text-background">1</span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{t("onboarding.name")}</h3>
                                <label htmlFor="onboarding-server-name" className="sr-only">{t("onboarding.name")}</label>
                                <input ref={nameRef} id="onboarding-server-name" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} autoComplete="off" placeholder={t("onboarding.namePlaceholder")} aria-invalid={!!error} aria-describedby={`onboarding-name-hint${error ? " onboarding-name-error" : ""}`} className={`mt-3 block min-h-12 w-full rounded-sm border border-white/20 bg-background px-3 py-2 text-base ${focusRing}`} />
                                <p id="onboarding-name-hint" className="mt-2 text-xs leading-5 text-foreground-muted">{t("onboarding.nameHint")}</p>
                                {error && <p id="onboarding-name-error" role="alert" className="mt-2 text-sm text-red-200">{error}</p>}
                            </div></div>
                        </li>
                        <li className="rounded-sm border border-white/10 bg-background/30 p-4">
                            <div className="flex items-start gap-3"><span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-bold text-background">2</span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{t("onboarding.release")}</h3>
                                <div className="relative mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">{(["stable", "nightly"] as const).map((channel) => <label key={channel} className={`group flex max-sm:relative cursor-pointer items-start gap-2 rounded-sm border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold ${releaseChannel === channel ? "border-gold bg-gold/10" : "border-white/15 bg-surface"}`}>
                                    <input type="radio" name="release-channel" value={channel} checked={releaseChannel === channel} onChange={() => setReleaseChannel(channel)} aria-describedby={`release-${channel}-description`} className="mt-1 size-3.5 shrink-0 accent-gold" />
                                    <span className="flex items-center gap-1.5 text-sm font-medium">{t(`release.${channel}`)} <CircleHelp aria-hidden="true" className="size-3.5 text-gold/70" /></span>
                                    <span id={`release-${channel}-description`} role="tooltip" className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-2 hidden border border-white/15 bg-background px-3 py-2 text-xs font-normal leading-5 text-foreground shadow-xl group-hover:block group-focus-within:block">{releaseChannelInfo[channel]}{channel === "nightly" && <>{" "}{t("onboarding.nightlyTooltipUpdate")} {t("onboarding.nightlyTooltipPrefix")}<Link className="pointer-events-auto text-gold underline" href={NIGHTLY_INSTALLER_GUIDE_URL} target="_blank" rel="noreferrer">{t("onboarding.nightlyTooltipHere")}</Link>{t("onboarding.nightlyTooltipSuffix")}</>}</span>
                                </label>)}</div>
                                <p className="mt-3 text-xs leading-5 text-foreground-muted">{t("onboarding.releaseAvailabilityHint")}</p>
                            </div></div>
                        </li>
                        <li className="rounded-sm border border-white/10 bg-background/30 p-4">
                            <div className="flex items-start gap-3"><span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-bold text-background">3</span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{t("onboarding.region")}</h3>
                    <fieldset className="mt-3">
                        <legend className="sr-only">{t("onboarding.region")}</legend>
                        <div role="tablist" aria-label={t("onboarding.continent")} className="mt-3 flex flex-wrap gap-2">
                            {continents.map((item, index) => <button key={item.id} type="button" role="tab"
                                id={`continent-tab-${index}`} aria-selected={continent === index} aria-controls={item.regions.length ? "continent-regions" : undefined}
                                tabIndex={continent === index ? 0 : -1} disabled={!item.regions.length}
                                onClick={() => selectRegion(item.regions[0])}
                                onKeyDown={(event) => {
                                    const step = tabKeyStep(event.key, enabledContinents.indexOf(continent), enabledContinents.length);
                                    if (step === null) return;
                                    event.preventDefault();
                                    const next = enabledContinents[step];
                                    selectRegion(continents[next].regions[0]);
                                    document.getElementById(`continent-tab-${next}`)?.focus();
                                }}
                                className={`min-h-11 rounded-sm border px-3 py-2 text-sm ${focusRing} disabled:cursor-not-allowed disabled:opacity-45 ${continent === index ? "border-gold bg-gold/10 text-gold" : "border-white/15 text-foreground-muted"}`}>
                                {localizedContinentLabel(t, item.id)}{!item.regions.length && <span className="mt-1 block text-[0.65rem]">{t("onboarding.comingSoon")}</span>}
                            </button>)}
                        </div>
                        <div role="tabpanel" id="continent-regions" aria-labelledby={`continent-tab-${continent}`} className="mt-3 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">{summary?.regions.filter((region) => continents[continent].regions.some((key) => key === region.region)).map((region) => <label key={region.region} className={`relative flex cursor-pointer items-start gap-2 rounded-sm border p-3 transition-colors hover:border-gold/60 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold ${selected === region.region ? "border-gold bg-gold/10" : "border-white/15 bg-surface"}`}>
                            <input type="radio" name="region" value={region.region} checked={selected === region.region} onChange={() => selectRegion(region.region)} className="mt-1 size-3.5 shrink-0 accent-gold" />
                            <span className="min-w-0"><span className="block text-sm font-medium">{localizedRegionLabel(t, region.region)}</span><span className={`mt-2 block text-xs ${region.available ? "text-emerald-200" : "text-amber-200"}`}>{region.available ? t("onboarding.available") : t("onboarding.full")}{region.request ? ` · ${t("onboarding.requested")}` : ""}</span></span>
                        </label>)}</div>
                    </fieldset></div></div>
                        </li>
                        {offerAccess && entry?.available && <li className="rounded-sm border border-white/10 bg-background/30 p-4">
                            <fieldset className="min-w-0">
                                <legend className="flex items-center gap-3 text-sm font-semibold"><span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-gold font-bold text-background">4</span>{shared("access.title")}</legend>
                                <div className="mt-3 grid gap-2 sm:ml-10 sm:grid-cols-2">
                                    {(["private", "public"] as const).map(value => <label key={value} className={`flex cursor-pointer items-start gap-2 rounded-sm border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold ${access === value ? "border-gold bg-gold/10" : "border-white/15 bg-surface"}`}>
                                        <input type="radio" name="server-access" value={value} checked={value === access} onChange={() => setAccess(value)} className="mt-1 shrink-0 accent-gold" />
                                        <span className="text-sm font-medium">{shared(`access.${value}`)}<span className="mt-1 block text-xs font-normal leading-5 text-foreground-muted">{shared(`access.${value}Help`)}</span></span>
                                    </label>)}
                                </div>
                            </fieldset>
                        </li>}
                    </ol>
                </fieldset>
                {!canOffer && <p role="status" className="mt-4 text-sm text-gold">{t("onboarding.changed")}</p>}
                {canOffer && entry && !entry.available && <>
                    <p role="status" className="mt-4 text-sm text-gold">{entry.request
                        ? <RegionRequestMessage region={entry.region} />
                        : t("onboarding.regionFull", { region: localizedRegionLabel(t, entry.region) })}</p>
                    <RegionAlternative region={entry.region} summary={summary} catalog={catalog} onChoose={chooseAlternative} disabled={disabled || refreshBusy} />
                </>}
                {replacement && entry && !entry.available && <div role="alert" className="mt-4 border border-amber-200/40 bg-amber-200/10 p-4 text-sm">
                    <p>{t("onboarding.replaceWarning", { region: localizedRegionLabel(t, replacement), newRegion: localizedRegionLabel(t, entry.region) })}</p>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <button type="button" disabled={disabled || pending} onClick={() => { setReplacement(null); onRequest(entry.region); }} className={primaryButton}>{t("onboarding.replaceConfirm", { region: localizedRegionLabel(t, replacement), newRegion: localizedRegionLabel(t, entry.region) })}</button>
                        <button type="button" disabled={disabled || pending} onClick={() => setReplacement(null)} className={secondaryButton}>{t("onboarding.keepRequest", { region: localizedRegionLabel(t, replacement) })}</button>
                    </div>
                </div>}
                {pending && <p role="status" className="mt-4 text-sm text-gold">{t("onboarding.pendingHint")}</p>}
                {recovery}
                <div className="mt-5 flex flex-col-reverse gap-3 border-t border-white/10 pt-5 sm:flex-row sm:flex-wrap sm:justify-end">
                    <button type="button" onClick={onDismiss} className={secondaryButton}>{pending ? t("onboarding.closePending") : t("onboarding.close")}</button>
                    <button type="button" disabled={refreshBusy} aria-busy={refreshBusy} onClick={refreshAvailability} className={secondaryButton}>
                        {refreshBusy && <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />}
                        {t("onboarding.refresh")}
                    </button>
                    <button type="submit" disabled={disabled || !canOffer || !entry || (!entry.available && entry.request !== null)} className={primaryButton}>{pending ? t("onboarding.submitting") : entry?.available !== false ? t("onboarding.create") : entry.request ? t("onboarding.requestedButton") : t("onboarding.request")}</button>
                </div>
            </form>}
        </div>
    </dialog>;
}
