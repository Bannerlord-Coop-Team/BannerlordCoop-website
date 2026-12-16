import type { Metadata } from "next";
import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getOpenGraphLocale, getTranslations } from "@/app/lib/localization/server";
import { getEnabledLocales } from "@/app/lib/localization/registry";
import { ImpersonationBanner } from "@/app/components/admin/ImpersonationBanner";
import { SITE_IMAGE } from "@/app/lib/structured-data";
import "./globals.css";
import { latinFontClasses } from "./fonts/latin";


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
      className={`${latinFontClasses} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <LocalizationProvider locale={locale} messages={messages} enabledLocales={getEnabledLocales()}>
          <ImpersonationBanner />{children}
        </LocalizationProvider>
      </body>
    </html>
  );
}
