import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const disableNodeWebStorage = "--no-experimental-webstorage";

export default defineConfig({
    resolve: {
        alias: { "@": fileURLToPath(new URL("./src", import.meta.url)), "server-only": fileURLToPath(new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)) },
    },
    esbuild: { jsx: "automatic" },
    test: {
        environment: "jsdom",
        poolOptions: {
            forks: {
                // Vitest preserves Node's storage globals when setting up jsdom.
                execArgv: process.allowedNodeEnvironmentFlags.has(disableNodeWebStorage) ? [disableNodeWebStorage] : [],
            },
        },
        include: ["src/**/*.component.test.tsx"],
    },
});
