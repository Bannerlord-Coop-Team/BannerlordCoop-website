import type { NextConfig } from "next";
import { NIGHTLY_GATEWAY_ORIGIN } from "./src/app/lib/nightly/links";
import { remoteImagePatterns } from "./src/app/lib/remote-image-hosts";

const nextConfig: NextConfig = {
    turbopack: {root: process.cwd()},
    experimental: { serverActions: { bodySizeLimit: "22mb" } },
    output: process.env.WORKERS_CI === "1" ? "standalone" : undefined,
    async rewrites() {
        const locales = ["de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"];
        return locales.flatMap((locale) => [
            { source: `/${locale}/linux`, destination: `/linux?lang=${locale}` },
            { source: `/${locale}/linux/:path*`, destination: `/linux/:path*?lang=${locale}` },
        ]);
    },
    async redirects() {
        return [
            {
                source: "/server/install.ps1",
                destination: `${NIGHTLY_GATEWAY_ORIGIN}/install.ps1`,
                permanent: true,
            },
            {
                source: "/server/install.cmd",
                destination: `${NIGHTLY_GATEWAY_ORIGIN}/install.cmd`,
                permanent: true,
            },
            {
                source: "/server/install.sh",
                destination: `${NIGHTLY_GATEWAY_ORIGIN}/install.sh`,
                permanent: true,
            },
            {
                source: "/server/install-linux.sh",
                destination: `${NIGHTLY_GATEWAY_ORIGIN}/install-linux.sh`,
                permanent: true,
            },
            // Retired external-console links carry no managed identity, so they return to discovery.
            {
                source: "/servers/live/:serverId",
                destination: "/servers",
                permanent: false,
            },
        ];
    },
    images: {
        remotePatterns: remoteImagePatterns,
    },
};

export default nextConfig;
