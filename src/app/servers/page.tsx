import { ownerMaintenanceMessage } from "@/app/lib/hosting/owner-maintenance";
import { LocalizationProvider } from "@/app/lib/localization/client";
import type { Translator } from "@/app/lib/localization/types";
import { getLocale, getMessages, getTranslations } from "@/app/lib/localization/server";
import { Suspense } from "react";
import { MembershipNextStep } from "@/app/components/servers/MembershipNextStep";
import { composeOnboarding, identityStep, type AccountStatus } from "@/app/lib/hosting/membership-onboarding";
import { Navbar } from "@/app/components/layout/Navbar";
import { NavbarFallback } from "@/app/components/layout/NavbarFallback";
import { AllServersDirectory } from "@/app/components/servers/AllServersDirectory";
import { GameVersionNotice } from "@/app/components/servers/GameVersionNotice";
import { PublicDirectoryRefresh } from "@/app/components/servers/PublicDirectoryRefresh";
import { parsePublicDirectoryQuery } from "@/app/components/servers/public-directory-query";
import {
    ServerDirectoryTable,
    type ManagedServerDirectoryEntry,
} from "@/app/components/servers/ServerDirectoryTable";
import type { MyServerListItem } from "@/app/lib/control-plane/types";
import { getServerOnboarding, listAllMyServers } from "@/app/lib/hosting/my-servers-server";
import { prepareWebsiteAccountStatusRequest } from "@/app/lib/hosting/website-account-status";
import { ServerOnboarding } from "@/app/components/servers/ServerOnboarding";
import type { OnboardingSummary } from "../../../supabase/functions/_shared/server-onboarding-contract";
import { listPublicServers } from "@/app/lib/hosting/public-servers";
import { connectionAddress } from "@/app/lib/hosting/connection-address";
import { hasImpersonationSelection } from "@/app/lib/auth/impersonation-selection";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import {
    LoaderCircle,
    Server,
    ShieldCheck,
} from "lucide-react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-dynamic";

/** Resolves directory metadata from the same explicit locale as its content. */
export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getTranslations("servers");
    return { title: t("metadata.title"), description: t("metadata.description"), alternates: { canonical: "/servers" } };
}

/** Starts independent requests without holding the directory shell behind account status. */
export default async function ServersPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
    const publicInventory = loadPublicInventory();
    const viewer = loadViewer();
    const hostingStatus = viewer.then(({ user, accessToken, accountRead }) => loadHostingStatus(user, accessToken, accountRead));

    const locale = await getLocale();
    const [{ t, number }, messages] = await Promise.all([
        getTranslations("servers", locale), getMessages(["servers", "server-common"], locale),
    ]);

    const managedInventory = viewer.then(({ user, accessToken, inventory }) => loadManagedInventory(user, accessToken, inventory, t));
    const publicDirectoryQuery = parsePublicDirectoryQuery(await searchParams ?? {});
    return (
        <LocalizationProvider locale={locale} messages={messages}>
            <Suspense fallback={<NavbarFallback />}>
                <Navbar viewer={viewer.then(({ user }) => ({ user }))} />
            </Suspense>
            <main className="min-h-svh bg-background">
                <div className="site-container py-10 sm:py-14">
                <section className="flex flex-col justify-between gap-7 lg:flex-row lg:items-end" aria-labelledby="servers-heading">
                    <div>
                        <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">
                            {t("page.eyebrow")}
                        </p>
                        <h1 id="servers-heading" className="mt-3 font-display text-4xl font-semibold text-foreground sm:text-5xl">
                            {t("page.heading")}
                        </h1>
                    </div>

                    <Suspense fallback={<DirectoryLoading label={t("page.counts")} />}>
                        {publicInventory.then(({ allServers, publicServersError }) => (
                            <dl className="grid grid-cols-2 border border-white/10 bg-surface">
                                <DirectoryStat icon={Server} label={t("page.publicTotal")} value={publicServersError ? t("table.unknownPlayers") : number(allServers.length)} />
                                <DirectoryStat icon={ShieldCheck} label={t("page.onlineTotal")} value={publicServersError ? t("table.unknownPlayers") : number(allServers.filter(server => server.status === "Online").length)} />
                            </dl>
                        ))}
                    </Suspense>
                </section>

                <GameVersionNotice t={t} />

                <Suspense fallback={<DirectoryLoading label={t("page.hosting")} />}>
                    {Promise.all([hostingStatus, managedInventory]).then(([{ user, identity, account, onboarding, impersonating }, { ownedIds }]) => {
                        const websiteSummary = composeOnboarding(user?.id ?? null, identity, account, onboarding, ownedIds);
                        return user ? <ServerOnboarding impersonating={impersonating} userId={user.id} summary={onboarding} websiteSummary={websiteSummary} /> : <MembershipNextStep summary={websiteSummary} />;
                    })}
                </Suspense>

                <section id="my-servers" className="mt-12" aria-labelledby="my-servers-heading">
                    <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
                        <div>
                            <p className="font-label text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-gold">
                                {t("page.myEyebrow")}
                            </p>
                            <h2 id="my-servers-heading" className="mt-2 font-display text-3xl font-semibold text-foreground sm:text-4xl">
                                {t("page.myHeading")}
                            </h2>
                        </div>
                    </div>
                    <Suspense fallback={<DirectoryLoading label={t("page.managed")} />}>
                        {managedInventory.then(({ user, managedServers, managedServersError, ownedIds }) => (
                            user ? (
                                <div>
                                    <p className="mb-4 text-sm text-foreground-muted">{t("page.associatedCount", { count: managedServers.length, countLabel: number(managedServers.length) })}</p>
                                    {managedServersError && (
                                        <p role="alert" className="mb-4 border-l-2 border-crimson bg-crimson/10 px-4 py-3 text-sm text-red-200">
                                            {managedServersError}
                                        </p>
                                    )}
                                    <h3 className="mb-3 font-semibold">{t("page.ownedHeading")}</h3>
                                    <ServerDirectoryTable servers={managedServers.filter(server => ownedIds.includes(server.id))} emptyMessage={t("page.noOwned")} />
                                    <h3 className="mb-3 mt-6 font-semibold">{t("page.associatedHeading")}</h3>
                                    <ServerDirectoryTable
                                        servers={managedServers.filter(server => !ownedIds.includes(server.id))}
                                        emptyMessage={managedServersError
                                            ? t("page.noManaged")
                                            : t("page.noAssociated")}
                                    />
                                </div>
                            ) : (
                                <div className="flex min-h-36 flex-col items-center justify-center gap-4 border border-dashed border-white/15 bg-surface px-6 text-center">
                                    <p className="text-sm text-foreground-muted">
                                        {t("page.signInHint")}
                                    </p>
                                    <Link
                                        href="/login?next=/servers"
                                        className="inline-flex min-h-10 items-center justify-center border border-gold/35 bg-gold/[0.07] px-5 font-label text-xs font-semibold uppercase tracking-[0.12em] text-gold transition-colors hover:border-gold/60 hover:bg-gold/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                                    >
                                        {t("page.signIn")}
                                    </Link>
                                </div>
                            )
                        ))}
                    </Suspense>
                </section>

                <section className="mt-14" aria-labelledby="all-servers-heading">
                    <PublicDirectoryRefresh />
                    <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
                        <div>
                            <p className="font-label text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-gold">
                                {t("page.publicEyebrow")}
                            </p>
                            <h2 id="all-servers-heading" className="mt-2 font-display text-3xl font-semibold text-foreground sm:text-4xl">
                                {t("page.publicHeading")}
                            </h2>
                        </div>
                    </div>
                    <Suspense fallback={<DirectoryLoading label={t("page.public")} />}>
                        {readPublicDirectorySnapshot(publicInventory).then(({ allServers, publicServersError, renderedAt }) => <>
                            <p className="mb-4 text-sm text-foreground-muted">
                                {publicServersError ? t("page.unavailable") : t("page.publicCount", { count: allServers.length, countLabel: number(allServers.length) })}
                            </p>
                        {publicServersError ? (
                            <p role="alert" className="border-l-2 border-crimson bg-crimson/10 px-4 py-3 text-sm text-red-200">{t(publicServersError)}</p>
                        ) : <AllServersDirectory servers={allServers} renderedAt={renderedAt} initialQuery={publicDirectoryQuery} />}
                        </>)}
                    </Suspense>
                </section>
                </div>
            </main>
        </LocalizationProvider>
    );
}

/** Timestamps the directory snapshot once all upstream pages are available for rendering. */
async function readPublicDirectorySnapshot(inventory: ReturnType<typeof loadPublicInventory>) {
    return { ...await inventory, renderedAt: Date.now() };
}

/** Private requests share one verified user/session pair for this render. */
async function loadViewer() {
    let user: User | null = null;
    let accessToken: string | null = null;
    let client: SupabaseClient | null = null;
    let inventory: Promise<PromiseSettledResult<MyServerListItem[]>> | undefined;
    let accountRead: Promise<PromiseSettledResult<Awaited<ReturnType<typeof prepareWebsiteAccountStatusRequest>>>> | undefined;
    const controller = new AbortController();

    try {
        const viewer = await getSupabaseServerViewer({
            // The owner API checks its own current authority. Never render this
            // read before the viewer also verifies the matching user/session.
            onReadOnlySession: token => ({
                inventory: Promise.allSettled([listAllMyServers(token, controller.signal)]).then(([result]) => result),
                account: Promise.allSettled([prepareWebsiteAccountStatusRequest(token)]).then(([result]) => result),
            }),
        });
        ({ client, user, accessToken } = viewer);
        inventory = viewer.read?.inventory;
        accountRead = viewer.read?.account;
        if (!user || !accessToken) controller.abort();
    } catch {
        controller.abort();
        // Keep the public server directory available when auth is not configured.
    }

    return { user, accessToken, client, inventory, accountRead };
}

/** Keep account synchronization before allocation reads, outside either directory's path. */
async function loadHostingStatus(user: User | null, accessToken: string | null,
    accountRead: Promise<PromiseSettledResult<Awaited<ReturnType<typeof prepareWebsiteAccountStatusRequest>>>> | undefined) {
    // Resolve authoritative identities before any allocation fetch. No metadata/email fallback.
    const identity = identityStep(user);
    let account: AccountStatus | null = null;
    if (user && accessToken) {
        try {
            if (!accountRead) throw new Error("Account read was not prepared.");
            const prepared = await accountRead;
            if (prepared.status === "rejected") throw prepared.reason;
            account = await prepared.value(user);
        } catch { /* Independent CP grants must remain usable during membership outages. */ }
    }
    let onboarding: OnboardingSummary | null = null;
    if (user && accessToken && identity === null) {
        try { onboarding = await getServerOnboarding(accessToken); }
        catch { /* Unknown eligibility/capacity must never become a positive or empty snapshot. */ }
    }
    return { user, identity, account, onboarding, impersonating: !!user && await hasImpersonationSelection() };
}

/** Loads authenticated managed inventory once for all private directory sections. */
async function loadManagedInventory(user: User | null, accessToken: string | null,
    inventory: Promise<PromiseSettledResult<MyServerListItem[]>> | undefined, t: Translator["t"]) {
    let listed: MyServerListItem[] = [];
    let managedServersError = "";
    if (user) {
        if (!accessToken) {
            managedServersError = t("page.error.sessionUnavailable");
        } else {
            try {
                if (!inventory) throw new Error("Authenticated inventory read was not started.");
                const result = await inventory;
                if (result.status === "rejected") throw result.reason;
                listed = result.value;
            } catch (error) {
                console.error("Managed server inventory failed to load", error);
                managedServersError = await ownerMaintenanceMessage(error) ?? t("page.error.managedUnavailable");
            }
        }
    }
    return {
        user,
        managedServers: listed.map(toDirectoryServer),
        managedServersError,
        ownedIds: listed.filter(server => server.accessRole === "owner").map(server => server.serverId),
    };
}

/** Game states that cannot accept players, so the public directory omits them. */
const OFFLINE_GAME_STATES: ReadonlySet<string> = new Set(["stopped", "failed"]);

/** Directory status of each game state that players can join or wait for. */
const LIVE_STATUSES: ReadonlyMap<string, "Online" | "Asleep" | "Starting"> = new Map([
    ["running", "Online"], ["asleep", "Asleep"], ["starting", "Starting"],
] as const);

/** Loads joinable public inventory (offline servers hidden) independently, keeping failures inside its section. */
async function loadPublicInventory() {
    let allServers: (ManagedServerDirectoryEntry & { passwordProtected: boolean })[] = [];
    let publicServersError = "";
    try {
        const listedServers = (await listPublicServers())
            .filter(server => !OFFLINE_GAME_STATES.has(server.observedGameState ?? ""));
        allServers = listedServers.map(server => ({
            id: server.serverId,
            name: server.displayName,
            status: LIVE_STATUSES.get(server.observedGameState ?? "") ?? "Unknown",
            connectionType: "Direct",
            joinUrl: "",
            connectionAddress: connectionAddress(server.connectionIp, server.gamePorts),
            players: server.playerCount ?? null,
            playerCountExpiresAt: server.playerCountExpiresAt,
            releaseChannel: server.releaseChannel,
            passwordProtected: server.passwordProtected,
        }));
    } catch {
        publicServersError = "page.error.publicUnavailable";
    }
    return { allServers, publicServersError };
}

/** Announces a section's pending data while respecting reduced-motion preferences. */
function DirectoryLoading({ label }: { label: string }) {
    return <div role="status" className="flex min-h-24 items-center justify-center gap-3 text-sm text-foreground-muted">
        <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" />
        <span>{label}</span>
    </div>;
}

/** Maps an authenticated server record into its directory presentation. */
function toDirectoryServer(server: MyServerListItem): ManagedServerDirectoryEntry {
    // A held server can still report `starting`. The control plane never reports a held one as `asleep`.
    const isHeldStart = server.observedGameState === "starting" && Boolean(server.subscriptionHold);
    const liveStatus = isHeldStart ? undefined : LIVE_STATUSES.get(server.observedGameState);
    const isStopped = server.observedGameState === "stopped"
        || ["stopped", "suspended"].includes(server.operationState);
    return {
        id: server.serverId,
        name: server.displayName,
        status: liveStatus ?? (isStopped ? "Offline" : "Unknown"),
        connectionType: "Direct",
        joinUrl: `bannerlordcoop://join/${encodeURIComponent(server.serverId)}`,
        connectionAddress: connectionAddress(server.connectionIp ?? null, server.gamePorts ?? []),
        players: null,
        manageUrl: `/servers/${encodeURIComponent(server.serverId)}`,
    };
}

/** Displays one public-directory total. */
function DirectoryStat({
    icon: Icon,
    label,
    value,
}: {
    icon: typeof Server;
    label: string;
    value: number | string;
}) {
    return (
        <div className="min-w-24 border-r border-white/10 px-4 py-3 last:border-r-0 sm:min-w-32 sm:px-5">
            <dt className="flex items-center gap-1.5 font-label text-[0.6rem] font-semibold uppercase tracking-[0.14em] text-foreground-muted">
                <Icon aria-hidden="true" className="size-3.5 text-gold-muted" />
                {label}
            </dt>
            <dd className="mt-1.5 font-display text-2xl font-semibold leading-none text-foreground">
                {value}
            </dd>
        </div>
    );
}
