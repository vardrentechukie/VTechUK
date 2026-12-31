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
import { brand, brandTitle } from "@/config/brand";

export const metadata: Metadata = { title: { default: brandTitle, template: `%s · ${brand.name}` }, description: brand.positioning, applicationName: brand.name, manifest: "/manifest.webmanifest", appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" }, icons: { icon: [{ url: brand.assets.iconSvg, type: "image/svg+xml" }, { url: brand.assets.icon192, sizes: "192x192", type: "image/png" }], apple: { url: brand.assets.appleTouchIcon, sizes: "180x180" } }, robots: { index: false } };
export const viewport: Viewport = { themeColor: brand.chrome.themeColour, width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-GB" data-theme="light"><body>{children}</body></html>;
}
