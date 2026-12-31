import { isAuthApiError } from "@supabase/supabase-js";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { V2Result } from "@/app/components/servers-v2/client";
import { ServerLists, type OwnServer } from "@/app/components/servers-v2/ServerLists";
import { getLoginUrl } from "@/app/lib/auth/redirect";
import { listMyV2Servers, listPublicV2Servers, readV2Funding } from "@/app/lib/control-plane-v2/api";
import { readErrorCode, type V2Funding, type V2PublicServers, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getTranslations } from "@/app/lib/localization/server";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Names the browser tab; search engines stay out until V2 replaces the present list. */
export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getTranslations("server-v2");
    return { title: t("list.title"), robots: { index: false } };
}

/** Loads the public servers for anyone, and the viewer's own once they are signed in. */
export default async function ServersRoute({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
    const [{ page: asked }, requestHeaders, locale, viewer] = await Promise.all([searchParams, headers(), getLocale(), readViewer()]);
    const page = typeof asked === "string" && /^[1-9]\d{0,2}$/u.test(asked) ? Number(asked) : 1;
    const [publicServers, mine, messages] = await Promise.all([
        // Behind Cloudflare only the first header is sure to be the visitor, who can send any x-forwarded-for; other hosts fill in that one.
        listPublicV2Servers(page, requestHeaders.get("cf-connecting-ip") ?? requestHeaders.get("x-forwarded-for")).then(read<V2PublicServers>),
        viewer === null ? null : readMine(viewer.userId, viewer.accessToken),
        getMessages(["server-v2", "servers"], locale),
    ]);
    const ownsNone = mine?.ok && !mine.data.some(({ isOwner, isDeleted }) => isOwner && !isDeleted);
    const funding = viewer !== null && ownsNone ? await readV2Funding(viewer.accessToken).then(read<V2Funding>) : null;
    return <LocalizationProvider locale={locale} messages={messages}><ServerLists mine={mine} funding={funding} signInUrl={getLoginUrl("/v2/servers")} publicServers={publicServers} page={page} /></LocalizationProvider>;
}

/** Who is signed in; null for nobody, also when the sign-in ended elsewhere, because anyone may see the public servers. */
async function readViewer(): Promise<{ userId: string; accessToken: string } | null> {
    try {
        const { user, accessToken } = await getSupabaseServerViewer();
        return user === null || accessToken === null ? null : { userId: user.id, accessToken };
    } catch (error) {
        if (isAuthApiError(error)) return null;
        throw error;
    }
}

/** The viewer's servers with only what the list shows. */
async function readMine(userId: string, accessToken: string): Promise<V2Result<OwnServer[]>> {
    const mine = await read<V2ServerView[]>(await listMyV2Servers(accessToken));
    if (!mine.ok) return mine;
    return { ok: true, data: mine.data.map((server) => ({ guid: server.server_guid, name: server.name, isOwner: server.user_id === userId, isDeleted: server.deleted_at !== null })) };
}

/** What the API answered, or its error code. */
async function read<T>(reply: Response): Promise<V2Result<T>> {
    if (!reply.ok) return { ok: false, code: readErrorCode(await reply.json().catch(() => null)) };
    return { ok: true, data: await reply.json() as T };
}
