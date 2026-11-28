export const WEBSITE_ACCOUNT_LABEL_RPC = "admin_vps_owner_labels";
const ACCOUNT_LABEL_BATCH_SIZE = 1000;

/** Normalizes website principals for the UUID lookup and leaves legacy Discord principals out of it. */
export function websiteAccountId(principal: string): string | null {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(principal)
        ? principal.toLowerCase()
        : null;
}

/** Call after admin authorization with only the principals from the authorized view. */
export async function readWebsiteAccountLabels(
    principals: readonly string[],
    readBatch: (params: { p_account_ids: string[] }) => Promise<unknown>,
): Promise<Record<string, string>> {
    const accountIds = [...new Set(principals.map(websiteAccountId).filter(id => id !== null))];
    const labels: Record<string, string> = {};
    for (let offset = 0; offset < accountIds.length; offset += ACCOUNT_LABEL_BATCH_SIZE) {
        const batch = accountIds.slice(offset, offset + ACCOUNT_LABEL_BATCH_SIZE);
        const rows = await readBatch({ p_account_ids: batch });
        if (!Array.isArray(rows)) throw new Error("Invalid website account label response");
        const requested = new Set(batch);
        for (const row of rows) {
            if (row && requested.has(row.account_id) && typeof row.label === "string" && row.label.length > 0) {
                labels[row.account_id] = row.label;
            }
        }
    }
    return labels;
}
