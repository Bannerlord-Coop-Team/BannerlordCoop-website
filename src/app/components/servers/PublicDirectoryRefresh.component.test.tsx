import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PublicDirectoryRefresh } from "./PublicDirectoryRefresh";

const { router } = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

it("refreshes visible tabs periodically and catches up on return", async () => {
    vi.useFakeTimers();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const root = createRoot(document.createElement("div"));
    try {
        await act(async () => root.render(<PublicDirectoryRefresh />));
        await act(async () => { vi.advanceTimersByTime(60_000); });
        expect(router.refresh).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("hidden");
        await act(async () => { vi.advanceTimersByTime(120_000); });
        expect(router.refresh).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("visible");
        await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
        expect(router.refresh).toHaveBeenCalledTimes(2);
    } finally {
        await act(async () => root.unmount());
        visibility.mockRestore();
        vi.useRealTimers();
    }
});
