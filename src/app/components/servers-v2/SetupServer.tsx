"use client";

import { Server } from "lucide-react";
import Link from "next/link";
import { linkPatreonAccount } from "@/app/account/actions";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { V2_MAX_NAME_LENGTH, type V2ErrorCode, type V2Funding, type V2NewServer, type V2RegionCapacity, type V2Visibility } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2Route, type V2Result } from "./client";
import { ChannelField, CHANNELS, chosenRegion, Field, RegionField, VisibilityField } from "./fields";
import { buttonClass, inputClass, primaryButtonClass, saveButtonClass } from "./styles";
import { Card, DialogActions, Modal } from "./ui";

/** Offers someone without a server to set one up, or first to become a member. */
export function SetupServer({ funding }: { funding: V2Result<V2Funding> }) {
    const { t } = useTranslations("server-v2");
    return <Card headingId="setup-server" icon={Server} title={t("setup.title")}>
        {!funding.ok ? <p role="alert" className="text-sm leading-6 text-red-300">{t(`error.${funding.code}`)}</p>
            : funding.data.is_funded ? <SetupOffer /> : <MembershipOffer />}
    </Card>;
}

/** Explains the card's next step beside its buttons. */
function Offer({ text, children }: { text: string; children: ReactNode }) {
    return <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-6 text-foreground-muted">{text}</p>
        <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
    </div>;
}

/** Opens the popup that sets up a server. */
function SetupOffer() {
    const { t } = useTranslations("server-v2");
    const [open, setOpen] = useState(false);
    return <>
        <Offer text={t("setup.help")}><button type="button" onClick={() => setOpen(true)} className={saveButtonClass}>{t("setup.button")}</button></Offer>
        {open && <SetupDialog onClose={() => setOpen(false)} />}
    </>;
}

/** Leads to the memberships, or to linking the Patreon account that already has one. */
function MembershipOffer() {
    const { t } = useTranslations("server-v2");
    return <Offer text={t("setup.linkOrJoin")}>
        <form action={linkPatreonAccount}><button type="submit" className={buttonClass}>{t("membership.linkPatreon")}</button></form>
        <Link href="/hosting" className={saveButtonClass}>{t("membership.link")}</Link>
    </Offer>;
}

/** Asks what the new server should be, creates it and opens its page, which shows the installation. */
function SetupDialog({ onClose }: { onClose: () => void }) {
    const { t } = useTranslations("server-v2");
    const router = useRouter();
    /** Null until loaded. */
    const [regions, setRegions] = useState<V2Result<V2RegionCapacity[]> | null>(null);
    const [name, setName] = useState("");
    const [channel, setChannel] = useState(CHANNELS[0]);
    const [preferred, setPreferred] = useState<string | null>(null);
    const [visibility, setVisibility] = useState<V2Visibility>("private");
    const [creating, setCreating] = useState(false);
    const [refusal, setRefusal] = useState<V2ErrorCode | null>(null);
    useEffect(() => { void requestV2Route<V2RegionCapacity[]>("regions").then(setRegions); }, []);
    const region = chosenRegion(regions, preferred);

    /** Creates the server; the dialog stays busy until the page of the new server has opened. */
    async function create(event: FormEvent) {
        event.preventDefault();
        if (!region?.free_slots || creating) return;
        setCreating(true);
        setRefusal(null);
        const newServer: V2NewServer = { name: name.trim(), region_code: region.region_code, visibility, release_channel: channel };
        const result = await requestV2Route<{ server_guid: string }>("servers", "POST", newServer);
        if (result.ok) return router.push(`/v2/servers/${result.data.server_guid}`);
        setCreating(false);
        setRefusal(result.code);
    }

    return <Modal title={t("setup.title")} onClose={onClose}>
        <form onSubmit={create}>
            <div className="mt-5 space-y-5 text-sm leading-6">
                <Field label={t("settings.name")}><input aria-label={t("settings.name")} value={name} maxLength={V2_MAX_NAME_LENGTH} disabled={creating} autoComplete="off" onChange={(event) => setName(event.target.value)} className={inputClass} /></Field>
                <Field label={t("settings.channel")}><ChannelField value={channel} disabled={creating} onChange={setChannel} /></Field>
                <Field label={t("move.region")}><RegionField found={regions} value={region} none={t("setup.full")} disabled={creating} onChange={setPreferred} /></Field>
                <Field label={t("visibility.label")}><VisibilityField value={visibility} disabled={creating} onChange={setVisibility} /></Field>
                {refusal !== null && <Refusal code={refusal} />}
            </div>
            <DialogActions onCancel={onClose}>
                <button type="submit" disabled={name.trim() === "" || !region?.free_slots || creating} className={primaryButtonClass}>{t(creating ? "setup.creating" : "setup.confirm")}</button>
            </DialogActions>
        </form>
    </Modal>;
}

/** Why the server was not created; two reasons mean something else here than on a server's own page. */
function Refusal({ code }: { code: V2ErrorCode }) {
    const { t } = useTranslations("server-v2");
    if (code === "FUNDING_DENIED") return <p role="alert" className="text-red-300">{t("setup.noMembership")} <MembershipLink /></p>;
    return <p role="alert" className="text-red-300">{t(code === "ALREADY_EXISTS" ? "setup.alreadyOwn" : `error.${code}`)}</p>;
}

/** Leads to where one becomes a member. */
export function MembershipLink() {
    const { t } = useTranslations("server-v2");
    return <Link href="/hosting" className="text-gold underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold">{t("membership.link")}</Link>;
}
