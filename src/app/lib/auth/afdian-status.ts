import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/** Reads whether the viewer's account has a linked Afdian user from the afdian-link Edge function; throws when unavailable. */
export async function readAfdianLinked(supabase: SupabaseClient, accessToken: string): Promise<boolean> {
    const { data, error } = await supabase.functions.invoke("afdian-link", { headers: { Authorization: `Bearer ${accessToken}` }, body: { operation: "status" } });
    if (error || typeof data?.linked !== "boolean") throw new Error("Afdian status unavailable");
    return data.linked;
}
