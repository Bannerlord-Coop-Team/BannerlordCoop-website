import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

test.use({ viewport: { width: 390, height: 780 } });

async function mountPicker(page: Page, submitSpacing: number) {
    const stylesheet = "src/app/globals.css";
    const styles = await postcss([tailwind()]).process(await readFile(stylesheet, "utf8"), { from: stylesheet });
    const fixture = await build({
        stdin: {
            contents: `
                import { createRoot } from "react-dom/client";
                import { SearchableCombobox } from "./src/app/components/admin/SearchableCombobox";

                function submit(event) {
                    event.preventDefault();
                    const formData = new FormData(event.currentTarget);
                    document.querySelector("output").textContent = formData.get("serverId");
                }

                createRoot(document.querySelector("main")).render(
                    <form className="mx-5 grid gap-3" style={{ marginTop: 88 }} onSubmit={submit}>
                        <div>
                            <label htmlFor="server" id="server-label">Server</label>
                            <SearchableCombobox
                                id="server" name="serverId" value="server-1" required
                                options={Array.from({ length: 20 }, (_, index) => ({
                                    label: "Server " + (index + 1), value: "server-" + (index + 1),
                                }))}
                                onChange={() => {}} className="min-h-10 w-full text-base"
                            />
                        </div>
                        <button type="submit" className="min-h-10" style={{ marginTop: ${submitSpacing} }}>Run</button>
                        <output />
                    </form>,
                );
            `,
            loader: "tsx",
            resolveDir: process.cwd(),
        },
        bundle: true,
        jsx: "automatic",
        write: false,
    });
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><main></main>');
    await page.addStyleTag({ content: styles.css });
    await page.addScriptTag({ content: fixture.outputFiles[0].text });
}

test("an open operations picker keeps Run in place for the first touch", async ({ page }) => {
    await mountPicker(page, 0);

    const picker = page.getByRole("combobox", { name: "Server" });
    const run = page.getByRole("button", { name: "Run" });
    await expect(run).toBeVisible();
    const position = await run.boundingBox();
    await picker.tap();
    const list = page.getByRole("listbox", { name: "Server" });
    await expect(list.getByRole("option", { name: "Server 1", exact: true })).toBeInViewport({ ratio: 1 });
    const bounds = (await list.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThan((await picker.boundingBox())!.y);
    expect(await run.boundingBox()).toEqual(position);
    await run.tap();
    await expect(page.locator("output")).toHaveText("server-1");
    await expect(picker).toHaveAttribute("aria-expanded", "false");
});

test("a picker near the top opens below the field with its first sorted option in view", async ({ page }) => {
    await mountPicker(page, 320);

    const picker = page.getByRole("combobox", { name: "Server" });
    await picker.tap();
    const list = page.getByRole("listbox", { name: "Server" });
    await expect(list.getByRole("option").first()).toHaveText("Server 1");
    await expect(list.getByRole("option").first()).toBeInViewport({ ratio: 1 });

    const field = (await picker.boundingBox())!;
    const popup = (await list.boundingBox())!;
    const viewportHeight = await page.evaluate(() => window.visualViewport!.height);
    expect(field.y).toBeLessThan(130);
    expect(popup.y).toBeGreaterThan(field.y + field.height);
    expect(popup.y + popup.height).toBeLessThanOrEqual(viewportHeight);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
    await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(list.getByRole("option").last()).toBeInViewport({ ratio: 1 });
});
