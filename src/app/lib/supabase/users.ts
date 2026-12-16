import "server-only";

import { hasAdminAccess } from "@/app/lib/auth/access";
import { accountDisplayName } from "@/app/lib/auth/account-display";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { discordUserSummary, uniqueDiscordUsers } from "@/app/lib/supabase/discord-users";
import type { User } from "@supabase/supabase-js";
import { readWebsiteAccountLabels, WEBSITE_ACCOUNT_LABEL_RPC } from "../../../../supabase/functions/_shared/website-account-labels";

export const AUTH_USERS_PAGE_SIZE = 1000;
export const AUTH_USERS_MAX_PAGES = 10;

export async function listSupabaseUsers() {
    const adminClient = getSupabaseAdminClient();
    const users: User[] = [];
    let truncated = false;

    for (let page = 1; page <= AUTH_USERS_MAX_PAGES; page += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({
            page,
            perPage: AUTH_USERS_PAGE_SIZE,
        });

        if (error) throw error;
        users.push(...data.users);

        if (data.users.length < AUTH_USERS_PAGE_SIZE) break;
        if (page === AUTH_USERS_MAX_PAGES) truncated = true;
    }

    return { users, truncated };
}

/** An administrator's Supabase user id and the name the website shows for them. */
export type AdminName = { id: string; name: string };

/** Names every administrator, for example for the VPS audit log (UI7); call only after admin authorization. */
export async function listAdminNames(): Promise<AdminName[]> {
    const { users, truncated } = await listSupabaseUsers();
    return adminNames(users, truncated);
}

/** Names the administrators in a user list; throws when the list is truncated, since a missing administrator would otherwise show silently as an id. */
export function adminNames(users: readonly User[], truncated: boolean): AdminName[] {
    if (truncated) throw new Error("The Supabase user list is truncated; administrator names are incomplete.");
    return users.filter(hasAdminAccess).map((user) => ({ id: user.id, name: accountDisplayName(user, user.email ?? user.id) }));
}

export async function listDiscordUsers() {
    const { users, truncated } = await listSupabaseUsers();
    return { users: uniqueDiscordUsers(users), truncated };
}

export async function listWebsiteAccounts() {
    const { users, truncated } = await listSupabaseUsers();
    return {
        users: users.map(user => ({
            accountId: user.id,
            label: user.email || user.phone || user.id,
            email: user.email || null,
            discordUserId: discordUserSummary(user)?.discordUserId ?? null,
        })),
        truncated,
    };
}
/** Resolve only the accounts present in the authorized VPS inventory. */
export async function readWebsiteOwnerLabels(accountIds: readonly string[]): Promise<Record<string, string>> {
    if (accountIds.length === 0) return {};
    const client = getSupabaseAdminClient();
    return readWebsiteAccountLabels(accountIds, async params => {
        const { data, error } = await client.rpc(WEBSITE_ACCOUNT_LABEL_RPC, params);
        if (error) throw error;
        return data;
    });
}

export type WebsiteAccountSummary = { accountId: string; label: string; email: string | null; discordUserId: string | null };

/** Resolves one displayed owner without enumerating the Auth directory. */
export async function getWebsiteAccount(accountId: string): Promise<WebsiteAccountSummary | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(accountId)) return null;
    const { data, error } = await getSupabaseAdminClient().auth.admin.getUserById(accountId);
    if (error) throw error;
    const user = data.user;
    return user ? { accountId: user.id, label: user.email || user.phone || user.id,
        email: user.email || null, discordUserId: discordUserSummary(user)?.discordUserId ?? null } : null;
}

/** Resolves one exact email on the server; callers never receive an account directory. */
export async function findWebsiteAccountByEmail(email: string): Promise<WebsiteAccountSummary | null> {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(normalized) || normalized.length > 320) return null;
    const { users } = await listSupabaseUsers();
    const user = users.find(candidate => candidate.email?.trim().toLowerCase() === normalized);
    return user ? { accountId: user.id, label: user.email || user.phone || user.id,
        email: user.email || null, discordUserId: discordUserSummary(user)?.discordUserId ?? null } : null;
}
