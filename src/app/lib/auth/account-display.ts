import type { User } from "@supabase/supabase-js";
import { displayNameFrom, firstNonBlank } from "../../../../supabase/functions/_shared/account-display-name";

/** Selects display metadata or the caller's fallback; never use these values for authorization. */
export function accountDisplayName(user: Pick<User, "user_metadata">, fallback: string = "Your account"): string {
    return displayNameFrom(user.user_metadata ?? {}) ?? fallback;
}

/** Names the account's linked Discord identity, or null when it has none. */
export function discordDisplayName(user: Pick<User, "identities">): string | null {
    const metadata = user.identities?.find(identity => identity.provider === "discord")?.identity_data;
    return firstNonBlank(metadata?.preferred_username, metadata?.user_name, metadata?.name, metadata?.full_name);
}
