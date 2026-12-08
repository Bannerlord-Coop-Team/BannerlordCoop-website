import { ControlPlaneAdminError } from "./control-plane-admin-protocol.ts";

// The one `vps-hosts` paging scan and its INV2 host projection, shared by the admin pages and the vps-renewal-alert function.
// Allow a full control-plane quota window per cursor, even across a long scan.
const MAXIMUM_THROTTLE_RETRIES = 10;
const MINIMUM_BACKOFF_MILLISECONDS = 1_000;
const MAXIMUM_BACKOFF_MILLISECONDS = 10_000;
const MAXIMUM_RETRY_AFTER_MILLISECONDS = 60_000;
const MAXIMUM_THROTTLE_WAIT_MILLISECONDS = 120_000;

/** One VPS the control plane has registered, keyed as the manager keys VPSs (INV2), with its occupied slot count. */
export type ControlPlaneHost = { providerId: string; vendorId: string; occupiedSlots: number };

/** The `vps-hosts` row fields the INV2 projection reads, before it validates them. */
export type ControlPlaneHostRow = { provider: unknown; name: string; occupiedSlots: unknown };

/** Keeps the join key (provider id, vendor service name) and occupied slot count of one `vps-hosts` row, or throws on a malformed row. */
export function toControlPlaneHost(host: ControlPlaneHostRow): ControlPlaneHost {
    if (typeof host.provider !== "string" || !Array.isArray(host.occupiedSlots)) throw new Error("CP host is invalid");
    return { providerId: host.provider, vendorId: host.name, occupiedSlots: host.occupiedSlots.length };
}

/** The INV2 join key: provider id plus vendor id, ignoring case as the manager does for vendor ids. */
export function vpsJoinKey(providerId: string, vendorId: string): string {
    return `${providerId}\u0000${vendorId.toLowerCase()}`;
}

/** Whether the CP has registered a VPS (INV2): its CP host, "unregistered", or "unknown" while the CP host list is unread. */
export type Registration = ControlPlaneHost | "unregistered" | "unknown";

/** Finds a vendor VPS's CP host over the INV2 join key, or "unregistered" when the CP has none. */
export function registrationLookup(hosts: readonly ControlPlaneHost[]): (providerId: string, vendorId: string) => ControlPlaneHost | "unregistered" {
    const byKey = new Map(hosts.map((host) => [vpsJoinKey(host.providerId, host.vendorId), host]));
    return (providerId, vendorId) => byKey.get(vpsJoinKey(providerId, vendorId)) ?? "unregistered";
}

/** The CP slots a VPS occupies: its CP host's, else none (unregistered or unknown). */
export function occupiedSlotsOf(registration: Registration): number {
    return typeof registration === "string" ? 0 : registration.occupiedSlots;
}

/** The `vps-hosts` request input for one page. */
export type VpsRead = {
    includeLiveData: boolean;
    includeProviderInventory?: false;
    storedAfter?: string | null;
};

/** The page fields the scan checks; each caller keeps its own wire type for the rest. */
export type RegisteredVpsPage = {
    nextCursor?: string | null;
    liveDataIncluded?: boolean;
    hosts: Array<{ name: string }>;
    runnerTargetSourceCommit?: string | null;
};

/** Loads the complete registered set in wire pages, backing off on throttling and restarting once when the inventory changes. */
export async function readRegisteredVpsInventory<Page extends RegisteredVpsPage>(
    read: (input: VpsRead, signal: AbortSignal) => Promise<Page>,
    includeLiveData: boolean,
    signal = new AbortController().signal,
): Promise<Page> {
    /** Reads one page, waiting out `rate_limited` refusals within the retry and wait budgets. */
    async function readPage(input: VpsRead) {
        let backoff = MINIMUM_BACKOFF_MILLISECONDS;
        let waited = 0;
        for (let retries = 0;; retries++) {
            signal.throwIfAborted();
            try {
                return await read(input, signal);
            } catch (error) {
                if (!(error instanceof ControlPlaneAdminError) || error.code !== "rate_limited"
                    || !error.retryable || retries >= MAXIMUM_THROTTLE_RETRIES) throw error;
                const delay = Math.min(MAXIMUM_RETRY_AFTER_MILLISECONDS,
                    Math.max(MINIMUM_BACKOFF_MILLISECONDS, error.retryAfterMilliseconds ?? backoff));
                if (waited + delay > MAXIMUM_THROTTLE_WAIT_MILLISECONDS) throw error;
                await waitForThrottle(delay, signal);
                waited += delay;
                backoff = Math.min(backoff * 2, MAXIMUM_BACKOFF_MILLISECONDS);
            }
        }
    }

    /** Follows the cursor to the last page, refusing malformed or repeating pages. */
    async function scan(): Promise<Page> {
        const hosts: Page["hosts"] = [];
        const seen = new Set<string>();
        let storedAfter: string | null = null;
        let runnerTargetSourceCommit: string | undefined;
        for (;;) {
            let page: Page;
            try {
                page = await readPage({ includeLiveData, includeProviderInventory: false, storedAfter });
            } catch (error) {
                // The old strict request parser refuses the initial paging option with this code.
                if (storedAfter === null && error instanceof ControlPlaneAdminError
                    && error.code === "invalid_request" && !error.retryable) {
                    return readPage(includeLiveData
                        ? { includeLiveData: true, includeProviderInventory: false }
                        : { includeLiveData: false });
                }
                throw error;
            }
            if (page.liveDataIncluded !== includeLiveData || !Array.isArray(page.hosts)
                || (page.nextCursor !== null && (typeof page.nextCursor !== "string" || !page.nextCursor
                    || page.nextCursor === storedAfter || page.hosts.length === 0))) {
                throw new ControlPlaneAdminError("invalid_response", "The VPS inventory page is invalid.");
            }
            for (const host of page.hosts) {
                if (typeof host.name !== "string" || seen.has(host.name)) {
                    throw new ControlPlaneAdminError("invalid_response", "The VPS inventory page repeats a host.");
                }
                seen.add(host.name);
                hosts.push(host);
            }
            runnerTargetSourceCommit = page.runnerTargetSourceCommit ?? runnerTargetSourceCommit;
            if (page.nextCursor === null) {
                return { ...page, hosts, ...(runnerTargetSourceCommit === undefined ? {} : { runnerTargetSourceCommit }) };
            }
            storedAfter = page.nextCursor;
        }
    }

    try {
        return await scan();
    } catch (error) {
        if (!(error instanceof ControlPlaneAdminError)
            || (error.code !== "vps_inventory_changed" && error.code !== "vps_inventory_cursor_expired"
                && error.code !== "vps_inventory_cursor_invalid")) throw error;
        return await scan();
    }
}

/** Resolves after `delay`, or rejects with the abort reason when the scan is cancelled first. */
function waitForThrottle(delay: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
        }, delay);
        function abort() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal.addEventListener("abort", abort, { once: true });
    });
}
