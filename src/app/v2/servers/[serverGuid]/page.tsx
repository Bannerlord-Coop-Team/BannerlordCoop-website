import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ServerProblem } from "@/app/components/servers-v2/Notices";
import { ServerPage } from "@/app/components/servers-v2/ServerPage";
import { parseTab } from "@/app/components/servers-v2/tabs";
import { getLoginUrl } from "@/app/lib/auth/redirect";
import { callV2 } from "@/app/lib/control-plane-v2/api";
import { parseServerGuid, readErrorCode, type V2DisplayStatus, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getTranslations } from "@/app/lib/localization/server";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";

type ServerRouteProps = { params: Promise<{ serverGuid: string }>; searchParams: Promise<{ tab?: string | string[] }> };

/** Names the browser tab; the page is private, so search engines stay out. */
export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getTranslations("server-v2");
    return { title: t("page.title"), robots: { index: false } };
}

/** Loads the server as the signed-in viewer and shows it, or why it cannot be shown. */
export default async function ServerRoute({ params, searchParams }: ServerRouteProps) {
    const serverGuid = parseServerGuid((await params).serverGuid);
    if (serverGuid === null) notFound();
    const { user, accessToken } = await getSupabaseServerViewer();
    if (user === null || accessToken === null) redirect(getLoginUrl(`/v2/servers/${serverGuid}`));

    const caller = { serverGuid, accessToken };
    const [serverReply, statusReply, locale, { tab }] = await Promise.all([
        callV2(caller, ""), callV2(caller, "status"), getLocale(), searchParams,
    ]);
    const messages = await getMessages(["server-v2", "cheats", "servers"], locale);
    if (!serverReply.ok) {
        const code = readErrorCode(await serverReply.json().catch(() => null));
        return <LocalizationProvider locale={locale} messages={messages}><ServerProblem code={code} tab={parseTab(tab)} /></LocalizationProvider>;
    }

    const server = await serverReply.json() as V2ServerView;
    const status = statusReply.ok ? await statusReply.json() as V2DisplayStatus : null;
    // The API does not return the viewer's role, so this repeats its rules; they only hide what the viewer may not do.
    const isOwner = server.user_id === user.id;
    const isMaintainer = user.app_metadata?.role === "Admin";
    return <LocalizationProvider locale={locale} messages={messages}>
        <ServerPage server={server} status={status} isOwner={isOwner} isMaintainer={isMaintainer} initialTab={parseTab(tab)} />
    </LocalizationProvider>;
}
