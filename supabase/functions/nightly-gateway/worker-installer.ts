import { PUBLIC_MANUAL_SERVER_ORIGIN } from "../../../nightly-gateway/src/origins.ts";

// The real Worker in front of an Edge handler, for the two gateways' contract tests only. It is not in test-harness.ts
// because the Worker's own tests import that file, and the two would then import each other.

/**
 * The Worker's entry module. It is imported at run time from a non-literal specifier so the website's `tsc` never
 * compiles it: it is typed against the Worker's own globals (Env, ExportedHandler), which only its tsconfig declares.
 */
const WORKER_ENTRY = "../../../nightly-gateway/src/index.ts";

/** The slice of the Worker entry module contract tests drive: `createGateway` over an injected fetch and log. */
type WorkerEntry = {
    createGateway(dependencies: {
        fetch: (url: string, init: RequestInit) => Promise<Response>;
        log: (event: Record<string, unknown>) => void;
    }): { fetch(request: Request, env: unknown): Promise<Response> };
};

/**
 * An installer posting forms to the real Worker, which forwards in-process to an Edge handler; also the Worker's logs.
 * The env has only the given function URLs and no database binding, since forwarded routes never open one.
 */
export async function workerInstaller(edgeHandler: (request: Request) => Promise<Response>, functionUrls: Record<string, string>) {
    const { createGateway } = await import(WORKER_ENTRY) as WorkerEntry;
    const logs: Record<string, unknown>[] = [];
    const worker = createGateway({ fetch: (url, init) => edgeHandler(new Request(url, init)), log: (event) => logs.push(event) });
    const env = { LEGACY_R2_ORIGIN: PUBLIC_MANUAL_SERVER_ORIGIN, ...functionUrls };
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    return {
        logs,
        post: (origin: string, path: string, form: string) => worker.fetch(new Request(`${origin}${path}`, { method: "POST", headers, body: form }), env),
    };
}
