import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import guidesDictionary from "@/app/lib/localization/dictionaries/en/guides.json";
import { showGameVersionNotice } from "@/app/components/servers/GameVersionNotice";
import sitemap from "@/app/sitemap";
import { guideLinks } from "./guides";
import GuidesPage, { generateMetadata } from "./page";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/components/layout/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/app/components/layout/Footer", () => ({ Footer: () => null }));

const english: Record<string, string> = guidesDictionary;

/** Renders the guides page into a detached element for DOM queries. */
async function render() {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await GuidesPage());
    return root;
}

describe("guides page", () => {
    it.runIf(showGameVersionNotice)("explains how to match the hosted game version before installing", async () => {
        const notice = (await render()).querySelector('aside[aria-labelledby="game-version-heading"]');
        expect(notice?.textContent).toContain("1.5.8");
        const steps = notice?.querySelectorAll("ol li");
        expect(steps?.[0].textContent).toContain("Properties");
        expect(steps?.[1].textContent).toContain("Game Versions & Betas and choose v1.5.7");
        expect(steps?.[2].textContent).toContain("War Sails");
    });

    it("shows every guide message, so the guide list and the dictionary agree", async () => {
        const root = await render();
        for (const hidden of root.querySelectorAll(".sr-only")) hidden.remove();
        const text = root.textContent;
        for (const [key, message] of Object.entries(english)) {
            if (key.startsWith("metadata.") || key.startsWith("links.")) continue;
            const shown = message.replace(/\{(\w+)\}/gu, (_, slot: string) => english[`links.${slot}`]);
            expect(text, key).toContain(shown);
        }
    });

    it("links every contents entry to a guide and every site link to a real route", async () => {
        const root = await render();
        const anchors = [...root.querySelectorAll<HTMLAnchorElement>("nav a")];
        expect(anchors.length).toBeGreaterThan(0);
        for (const anchor of anchors) expect(root.querySelector(anchor.getAttribute("href")!)).not.toBeNull();

        const appDirectory = join(process.cwd(), "src", "app");
        for (const link of Object.values(guideLinks)) {
            const anchor = root.querySelector<HTMLAnchorElement>(`a[href="${link.href}"]`);
            expect(anchor, link.href).not.toBeNull();
            if (link.external) {
                expect(anchor!.target).toBe("_blank");
                expect(anchor!.rel).toBe("noopener noreferrer");
                continue;
            }
            const route = join(appDirectory, ...link.href.split("/").filter(Boolean));
            expect(existsSync(join(route, "page.tsx")) || existsSync(join(route, "route.ts")), link.href).toBe(true);
        }
    });

    it("has its own canonical URL and is listed in the sitemap", async () => {
        expect(await generateMetadata()).toMatchObject({ title: english["metadata.title"], alternates: { canonical: "/guides" } });
        expect(sitemap().map((entry) => entry.url)).toContain("https://bannerlordcoop.com/guides");
    });
});
