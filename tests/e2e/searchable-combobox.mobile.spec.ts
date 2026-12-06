import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

test.use({ viewport: { width: 390, height: 780 } });

test("an open operations picker keeps Run in place for the first touch", async ({ page }) => {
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
                    <form className="mx-5 mt-64 grid gap-3" onSubmit={submit}>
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
                        <button type="submit" className="min-h-10">Run</button>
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

    const picker = page.getByRole("combobox", { name: "Server" });
    const run = page.getByRole("button", { name: "Run" });
    await expect(run).toBeVisible();
    const position = await run.boundingBox();
    await picker.tap();
    await expect(page.getByRole("listbox", { name: "Server" })).toBeVisible();
    expect(await run.boundingBox()).toEqual(position);
    await run.tap();
    await expect(page.locator("output")).toHaveText("server-1");
    await expect(picker).toHaveAttribute("aria-expanded", "false");
});
