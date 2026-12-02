import type { Metadata } from "next";
import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getOpenGraphLocale, getTranslations } from "@/app/lib/localization/server";
import { getEnabledLocales } from "@/app/lib/localization/registry";
import { ImpersonationBanner } from "@/app/components/admin/ImpersonationBanner";
import { SITE_IMAGE } from "@/app/lib/structured-data";
import localFont from "next/font/local";
import "./globals.css";

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  variable: "--font-inter-latin",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: "Arial",
});

const cormorantGaramond = localFont({
  src: [
    { path: "./fonts/cormorant-garamond-latin.woff2", weight: "500" },
    { path: "./fonts/cormorant-garamond-latin.woff2", weight: "600" },
    { path: "./fonts/cormorant-garamond-latin.woff2", weight: "700" },
  ],
  variable: "--font-cormorant-latin",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: "Times New Roman",
});

const barlowCondensed = localFont({
  src: [
    { path: "./fonts/barlow-condensed-latin-500.woff2", weight: "500" },
    { path: "./fonts/barlow-condensed-latin-600.woff2", weight: "600" },
    { path: "./fonts/barlow-condensed-latin-700.woff2", weight: "700" },
  ],
  variable: "--font-barlow-latin",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: "Arial",
});


/** Resolves shared metadata from the same explicit locale cookie as the root document. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslations("common");
  return {
  metadataBase: new URL("https://bannerlordcoop.com"),

  title: {
    default: "Bannerlord Co-op",
    template: "%s | Bannerlord Co-op",
  },

  description: t("metadata.description"),

  openGraph: {
    type: "website",
    locale: await getOpenGraphLocale(),
    siteName: "Bannerlord Co-op",
    title: "Bannerlord Co-op",
    description: t("metadata.description"),
    images: [{ ...SITE_IMAGE, alt: "Bannerlord Co-op" }],
  },

  twitter: {
    card: "summary_large_image",
    title: "Bannerlord Co-op",
    description: t("metadata.description"),
    images: [SITE_IMAGE.url],
  }
  };
}

/** Delivers only common messages globally; page providers own all page namespace payloads. */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const messages = await getMessages(["common"], locale);
  return (
    <html
      lang={locale}
      className={`${inter.variable} ${cormorantGaramond.variable} ${barlowCondensed.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <LocalizationProvider locale={locale} messages={messages} enabledLocales={getEnabledLocales()}>
          <ImpersonationBanner />{children}
        </LocalizationProvider>
      </body>
    </html>
  );
}
