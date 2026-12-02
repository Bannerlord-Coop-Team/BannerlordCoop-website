import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getTranslations, getOpenGraphLocale } from "@/app/lib/localization/server";
import { Hero } from "@/app/components/home/Hero";
import { CommunityStats } from "@/app/components/home/community/CommunityStats";
import { CoopFeatures } from "@/app/components/home/features/CampaignFeatures";
import { Roadmap } from "@/app/components/home/roadmap/Roadmap";
import { AboutProject } from "@/app/components/home/idea/AboutProject";
import { CommunityMedia } from "@/app/components/home/media/CommunityMedia";
import { DownloadSection } from "@/app/components/home/modulesection/DownloadSection";
import { Footer } from "@/app/components/layout/Footer";
import { Navbar } from "@/app/components/layout/Navbar";
import { getNetworkStats } from "@/app/lib/network-stats";
import { JsonLd, SITE_IMAGE, SITE_URL, organizationNode } from "@/app/lib/structured-data";
import type {Metadata} from "next";
import { Suspense } from "react";

// Resolves homepage metadata from the explicit request locale.
export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getTranslations("home");
    return {
        title: { absolute: t("metadata.title") },
        description: t("metadata.description"),
        alternates: {
            canonical: "/",
        },

        openGraph: {
            type: "website",
            locale: await getOpenGraphLocale(),
            url: "/",
            title: "Bannerlord Co-op",
            description:
                t("metadata.description"),
            images: [
                {
                    url: "/images/banner.png",
                    width: 1200,
                    height: 630,
                    alt: "Bannerlord Co-op",
                },
            ],
        },

        twitter: {
            card: "summary_large_image",
            title: "Bannerlord Co-op",
            description:
                t("metadata.description"),
            images: ["/images/banner.png"],
        },
    };
}

async function NetworkStatistics() {
    const stats = await getNetworkStats();
    return <CommunityStats {...stats} />;
}

// Delivers home messages to interactive leaves alongside server-rendered sections.
export default async function Home() {
    const locale = await getLocale();
    const messages = await getMessages(["home"], locale);

    return (
        <LocalizationProvider locale={locale} messages={messages}>
            <JsonLd data={{
                "@graph": [
                    organizationNode,
                    {
                        "@type": "WebSite",
                        "@id": `${SITE_URL}/#website`,
                        name: "Bannerlord Co-op",
                        url: SITE_URL,
                        publisher: { "@id": organizationNode["@id"] },
                    },
                    // Names the banner as the preferred search thumbnail; Google otherwise picks carousel video thumbnails.
                    {
                        "@type": "WebPage",
                        "@id": `${SITE_URL}/#webpage`,
                        url: SITE_URL,
                        isPartOf: { "@id": `${SITE_URL}/#website` },
                        about: { "@id": organizationNode["@id"] },
                        primaryImageOfPage: { "@type": "ImageObject", ...SITE_IMAGE },
                    },
                ],
            }} />
            <Navbar />
            <main>
                <Hero />
                <Suspense fallback={<CommunityStats loading playersOnline={null} dedicatedServersCount={null} battlesFoughtTotal={null} totalDownloads={null} />}>
                    <NetworkStatistics />
                </Suspense>
                <CommunityMedia />
                <CoopFeatures />
                <Roadmap />
                <AboutProject />
                <DownloadSection />
            </main>
            <Footer />
        </LocalizationProvider>
    );
}
