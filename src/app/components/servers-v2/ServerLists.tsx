"use client";

import { Lock, LockOpen, Moon, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useRegionLabel } from "@/app/components/ui/RegionSelector";
import { joinAddress, type V2DisplayStatus, type V2ErrorCode, type V2Funding, type V2PublicServer, type V2PublicServers } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2, type V2Result } from "./client";
import { SetupServer } from "./SetupServer";
import { StatePill } from "./StatePill";
import { buttonClass, emptyClass, listClass } from "./styles";
import { Card, CopyButton } from "./ui";

/** A server the viewer owns or manages. */
export type OwnServer = { guid: string; name: string; isOwner: boolean; isDeleted: boolean };
type ServerListsProps = { /** Null while signed out. */ mine: V2Result<OwnServer[]> | null; /** Null unless the viewer owns no server. */ funding: V2Result<V2Funding> | null; signInUrl: string; publicServers: V2Result<V2PublicServers>; /** The page of public servers shown, from 1. */ page: number };

/** The viewer's own servers above the public ones, which anyone sees; who owns none can set one up. */
export function ServerLists({ mine, funding, signInUrl, publicServers, page }: ServerListsProps) {
    const { t } = useTranslations("server-v2");
    return <main className="min-h-svh bg-background"><div className="site-container space-y-5 py-5 sm:py-6">
        <h1 className="font-display text-2xl font-semibold sm:text-4xl">{t("list.title")}</h1>
        {funding !== null && <SetupServer funding={funding} />}
        <Card headingId="my-servers" title={t("list.mine")}>
            <MyServers mine={mine} signInUrl={signInUrl} />
        </Card>
        <Card headingId="public-servers" title={t("list.public")} description={t("list.publicHelp")}>
            <PublicServers publicServers={publicServers} />
            <Pages page={page} hasMore={publicServers.ok && publicServers.data.has_more} />
        </Card>
    </div></main>;
}

/** The viewer's own servers, a way to sign in, or why they could not be loaded. */
function MyServers({ mine, signInUrl }: Pick<ServerListsProps, "mine" | "signInUrl">) {
    const { t } = useTranslations("server-v2");
    if (mine === null) return <Link href={signInUrl} className={buttonClass}>{t("list.signIn")}</Link>;
    if (!mine.ok) return <ListProblem code={mine.code} />;
    return <Rows empty={t("list.mineEmpty")}>{mine.data.map((server) => <OwnRow key={server.guid} server={server} />)}</Rows>;
}

/** One page of the public servers, or why it could not be loaded. */
function PublicServers({ publicServers }: Pick<ServerListsProps, "publicServers">) {
    const { t } = useTranslations("server-v2");
    if (!publicServers.ok) return <ListProblem code={publicServers.code} />;
    return <Rows empty={t("list.publicEmpty")}>{publicServers.data.servers.map((server) => <PublicRow key={server.server_guid} server={server} />)}</Rows>;
}

/** The rows of a list, or that there are none. */
function Rows({ empty, children }: { empty: string; children: ReactNode[] }) {
    return children.length === 0 ? <p className={emptyClass}>{empty}</p> : <ul className={listClass}>{children}</ul>;
}

/** Why a list could not be loaded. */
function ListProblem({ code }: { code: V2ErrorCode }) {
    const { t } = useTranslations("server-v2");
    return <div role="alert" className="text-sm leading-6 text-red-300">{t(`error.${code}`)}
        <button type="button" onClick={() => window.location.reload()} className={`${buttonClass} mt-3 flex`}><RotateCw aria-hidden="true" className="size-4" />{t("page.checkNow")}</button></div>;
}

/** A name someone else chose: whatever is in it, it stays inside its own row and in its own writing direction. */
function ServerName({ name }: { name: string }) {
    return <bdi className="block max-w-full overflow-hidden font-medium wrap-anywhere">{name}</bdi>;
}

/** One of the viewer's servers, linked to its page, with what it does right now. */
function OwnRow({ server: { guid, name, isOwner, isDeleted } }: { server: OwnServer }) {
    const { t } = useTranslations("server-v2");
    return <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
        <Link href={`/v2/servers/${guid}`} className="min-w-0 max-w-full hover:text-gold focus-visible:outline-2 focus-visible:outline-gold"><ServerName name={name} /></Link>
        <span className="text-foreground-muted">{t(isOwner ? "list.owner" : "list.manager")}</span>
        {isDeleted ? <span className="text-foreground-muted">{t("list.deleted")}</span> : <OwnStatus guid={guid} />}
    </li>;
}

/** Asks what a server does, because only its machine knows; one that doesn't answer must not hold up the page. */
function OwnStatus({ guid }: { guid: string }) {
    const { t } = useTranslations("server-v2");
    /** Null until answered. */
    const [status, setStatus] = useState<V2Result<V2DisplayStatus> | null>(null);
    useEffect(() => { void requestV2<V2DisplayStatus>(guid, "status").then(setStatus); }, [guid]);
    if (status === null) return <span role="status" className="text-foreground-muted">{t("list.checking")}</span>;
    return status.ok ? <StatePill status={status.data} /> : <span role="alert" className="text-red-300">{t(`error.${status.code}`)}</span>;
}

/** One public server and what a player needs to join it. */
function PublicRow({ server }: { server: V2PublicServer }) {
    const { t } = useTranslations("server-v2");
    const regionLabel = useRegionLabel();
    const address = joinAddress(server);
    const LockIcon = server.password_set ? Lock : LockOpen;
    return <li className="space-y-2 px-4 py-3 text-sm">
        <h3 className="min-w-0"><ServerName name={server.name} /></h3>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-foreground-muted">
            <span>{t("move.region")}: {regionLabel(server.region_code)}</span>
            <span className="inline-flex items-center gap-1.5"><LockIcon aria-hidden="true" className="size-3.5" />{t(server.password_set ? "list.passwordNeeded" : "list.noPassword")}</span>
            {server.sleeping && <span className="inline-flex items-center gap-1.5"><Moon aria-hidden="true" className="size-3.5" />{t("state.sleeping")}</span>}
        </p>
        {address === null ? <p className="text-foreground-muted">{t("list.asleep")}</p>
            : <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 font-mono text-xs break-all text-foreground-muted">{address.full}</code><CopyButton text={address.full} label={t("address.copy")} /></div>}
    </li>;
}

/** Links to the page before and after; none when everything fits on one. */
function Pages({ page, hasMore }: { page: number; hasMore: boolean }) {
    const { t } = useTranslations("server-v2");
    if (page === 1 && !hasMore) return null;
    return <nav aria-label={t("list.pages")} className="mt-4 flex items-center justify-between gap-3 text-sm">
        {page > 1 ? <Link href={`?page=${page - 1}`} className={buttonClass}>{t("list.previous")}</Link> : <span />}
        <span className="text-foreground-muted">{t("list.page", { page })}</span>
        {hasMore ? <Link href={`?page=${page + 1}`} className={buttonClass}>{t("list.next")}</Link> : <span />}
    </nav>;
}
