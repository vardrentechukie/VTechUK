import type { Metadata, Viewport } from "next";
import "@fontsource-variable/instrument-sans/wght.css";
import "@fontsource-variable/source-serif-4/opsz.css";
import "@fontsource-variable/source-serif-4/opsz-italic.css";
import "@fontsource-variable/geist-mono";
import "../styles/tokens.css";
import "./globals.css";
import { brand, brandTitle } from "@/config/brand";

export const metadata: Metadata = { title: { default: brandTitle, template: `%s · ${brand.name}` }, description: brand.positioning, applicationName: brand.name, manifest: "/manifest.webmanifest", appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" }, icons: { icon: brand.assets.icon192, apple: brand.assets.appleTouchIcon }, robots: { index: false } };
export const viewport: Viewport = { themeColor: brand.chrome.themeColour, width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-GB" data-theme="light"><body>{children}</body></html>;
}
