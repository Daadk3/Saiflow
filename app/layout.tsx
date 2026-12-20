import { cookies, headers } from "next/headers";
import { Cairo } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { THEME_STORAGE_KEY, isThemeChoice, themeInitScript } from "@/lib/theme";
import { env } from "@/lib/env";
import {
  gaScriptSrc,
  gaSnippet,
  metaPixelNoscriptSrc,
  metaPixelSnippet,
  validGaMeasurementId,
  validMetaPixelId,
} from "@/lib/analytics/config";
import { AnalyticsEvents } from "@/components/analytics/AnalyticsEvents";
import { Providers } from "./provider";
import "./globals.css";
import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import StickyMobileCTA from "@/components/StickyMobileCTA";
import StructuredData from "@/components/StructuredData";
import PreLaunchBanner from "@/components/PreLaunchBanner";
import { BARE_PAGE_HEADER } from "@/lib/bare-page";

/**
 * Cairo is self-hosted by next/font at build time and served from this site.
 * Arabic pages use it; English pages keep the system stack in globals.css.
 * Weights match the previous face: 400, 600 and 700, with Arabic and Latin
 * so mixed lines stay in the same face.
 */
const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = await getTranslations("meta");
  const title = t("title");
  const description = t("description");
  const ogLocale = locale.startsWith("ar") ? "ar_SA" : "en_US";

  return {
    title,
    description,
    keywords: ["sell digital products", "digital downloads", "online courses platform", "ebook marketplace", "template store", "digital commerce", "creator economy", "Arabic-language creators", "Arabic digital products", "Saudi digital marketplace", "سوق رقمي", "صناع المحتوى بالعربية", "منتجات رقمية بالعربية"],
    authors: [{ name: "Saiflow" }],
    creator: "Saiflow",
    publisher: "Saiflow",
    metadataBase: new URL("https://www.saiflow.io"),
    openGraph: {
      title,
      description,
      url: "https://www.saiflow.io",
      siteName: "Saiflow",
      images: [
        {
          url: "https://www.saiflow.io/og-image.png",
          width: 1200,
          height: 630,
        },
      ],
      locale: ogLocale,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["https://www.saiflow.io/twitter-image.png"],
    },
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "any" },
        { url: "/icon.png", type: "image/png" },
      ],
      apple: "/apple-icon.png",
    },
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Locale + direction are resolved on the server (from the locale cookie,
  // defaulting to Arabic) so RTL renders immediately — no client-side flash.
  const locale = await getLocale();
  const messages = await getMessages();
  const t = await getTranslations("nav");
  const dir = locale.startsWith("ar") ? "rtl" : "ltr";
  // A saved choice on the cookie wins. With none, the page is dark before
  // paint, and the blocking script applies the same default.
  const storedTheme = (await cookies()).get(THEME_STORAGE_KEY)?.value;
  const themeClass = isThemeChoice(storedTheme) ? storedTheme : "dark";
  // A bare page (the hosted agent chat at /a/<slug>, which may sit in an
  // iframe on another site) gets no site header, footer, banner or
  // analytics. Only middleware sets this header, and only for /a/*; a
  // visitor who sends it on another page only hides the chrome for themself.
  const bare = (await headers()).get(BARE_PAGE_HEADER) === "1";
  // Invalid ids are treated as unset, so a bad analytics value cannot
  // inject markup or change the page when the vars are absent.
  const metaPixelId = bare ? null : validMetaPixelId(env.NEXT_PUBLIC_META_PIXEL_ID);
  const gaMeasurementId = bare ? null : validGaMeasurementId(env.NEXT_PUBLIC_GA_MEASUREMENT_ID);
  const metaSnippet = metaPixelId ? metaPixelSnippet(metaPixelId) : null;
  const gaInline = gaMeasurementId ? gaSnippet(gaMeasurementId) : null;
  const gaSrc = gaMeasurementId ? gaScriptSrc(gaMeasurementId) : null;
  const metaNoscript = metaPixelId ? metaPixelNoscriptSrc(metaPixelId) : null;
  const analyticsOn = Boolean(metaSnippet || gaInline);

  return (
    <html lang={locale} dir={dir} className={themeClass} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {gaSrc ? <script async src={gaSrc} /> : null}
        {gaInline ? <script dangerouslySetInnerHTML={{ __html: gaInline }} /> : null}
        {metaSnippet ? <script dangerouslySetInnerHTML={{ __html: metaSnippet }} /> : null}
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/icon.png" type="image/png" />
        <link rel="apple-touch-icon" href="/apple-icon.png" />
        <StructuredData />
      </head>
      <body
        className={`bg-[#0a0a0a] text-white min-h-screen antialiased${
          locale.startsWith("ar") ? ` ${cairo.className}` : ""
        }`}
      >
        {bare ? null : <PreLaunchBanner />}
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>
            {analyticsOn ? <AnalyticsEvents /> : null}
            {metaNoscript ? (
              <noscript
                dangerouslySetInnerHTML={{
                  __html: `<img height="1" width="1" style="display:none" alt="" src="${metaNoscript.replace(/&/g, "&amp;")}" />`,
                }}
              />
            ) : null}
            <ErrorBoundary>
              {bare ? (
                children
              ) : (
                <>
                  <a href="#main-content" className="skip-to-main">
                    {t("skipToMain")}
                  </a>
                  <Navbar />
                  <main id="main-content" role="main" tabIndex={-1}>
                    {children}
                  </main>
                  <Footer />
                  <StickyMobileCTA />
                </>
              )}
            </ErrorBoundary>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
