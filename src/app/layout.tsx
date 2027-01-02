import type { Metadata, Viewport } from "next";
import "@fontsource/poppins/latin-400.css";
import "@fontsource/poppins/latin-400-italic.css";
import "@fontsource/poppins/latin-500.css";
import "@fontsource/poppins/latin-500-italic.css";
import "@fontsource/poppins/latin-600.css";
import "@fontsource/poppins/latin-600-italic.css";
import "@fontsource/poppins/latin-700.css";
import "@fontsource/poppins/latin-700-italic.css";
import "@fontsource-variable/geist-mono";
import "../styles/tokens.css";
import "./globals.css";
import { brand } from "@/config/brand";
import { baseUrl } from "@/domain/seo";

const platformSurface = process.env.SURFACE === "platform";
/** Public pages are indexable. Every private area sets noindex in its own layout, and the platform console is never indexed at all. */
export const metadata: Metadata = {
  metadataBase: new URL(baseUrl(process.env)),
  title: { default: brand.seoTitle, template: `%s | ${brand.name}` },
  description: brand.seoDescription, applicationName: brand.name, manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" },
  openGraph: { type: "website", locale: "en_GB", siteName: brand.name, title: brand.seoTitle, description: brand.seoDescription, url: "/" },
  twitter: { card: "summary_large_image", title: brand.seoTitle, description: brand.seoDescription },
  robots: platformSurface ? { index: false, follow: false } : { index: true, follow: true },
  ...(process.env.GOOGLE_SITE_VERIFICATION ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION } } : {}),
  icons: { icon: [{ url: brand.assets.iconSvg, type: "image/svg+xml" }, { url: brand.assets.icon192, sizes: "192x192", type: "image/png" }], apple: { url: brand.assets.appleTouchIcon, sizes: "180x180" } },
};
export const viewport: Viewport = { themeColor: brand.chrome.themeColour, width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-GB" data-theme="light"><body>{children}</body></html>;
}
