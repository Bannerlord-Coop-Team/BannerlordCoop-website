import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Deno Edge Functions may import npm: specifiers that the Node type program cannot resolve; such a file may opt
    // out of type checking only with a stated reason.
    files: ["supabase/functions/**/*.ts"],
    rules: { "@typescript-eslint/ban-ts-comment": ["error", { "ts-nocheck": "allow-with-description" }] },
  },
  {
    // Keep the captured Deno entry point identical to the deployed source.
    files: ["supabase/functions/network-stats-cached/index.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // V2 pages talk only to Control Plane V2, so they share nothing with the V1 server pages and their libraries.
    files: ["src/app/v2/**", "src/app/api/v2/**", "src/app/components/servers-v2/**", "src/app/lib/control-plane-v2/**", "cloudflare-worker.mjs", "scripts/dev-server.mjs"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "(^|/)(components/servers|components/admin|app/servers|app/api/servers|app/admin|lib/hosting|lib/control-plane|lib/console|lib/vps-manager|supabase/functions)(/|$)|^(\\.\\./)+(servers|admin|hosting|control-plane|console|vps-manager)(/|$)",
          message: "V2 code must not import V1 server code.",
        }],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".open-next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "nightly-gateway/worker-configuration.d.ts",
    // The character editors are their own Next.js app with their own lint config: npm --prefix subscription run lint.
    "subscription/**",
  ]),
]);

export default eslintConfig;
