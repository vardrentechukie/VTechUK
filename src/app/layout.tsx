import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "@fontsource/poppins/latin-600.css";
import "@fontsource-variable/inter";
import "@fontsource-variable/geist-mono";
import "../styles/tokens.css";
import "./globals.css";
import { brand, brandTitle } from "@/config/brand";

export const metadata: Metadata = { title: { default: brandTitle, template: `%s · ${brand.name}` }, description: brand.positioning, applicationName: brand.name, manifest: "/manifest.webmanifest", appleWebApp: { capable: true, title: brand.name, statusBarStyle: "black" }, icons: { icon: brand.assets.icon192, apple: brand.assets.appleTouchIcon }, robots: { index: false } };
export const viewport: Viewport = { themeColor: brand.chrome.themeColour, width: "device-width", initialScale: 1, viewportFit: "cover" };
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Every page is made when it is asked for, so that its scripts carry that visit's own code (src/proxy.ts).
  await connection();
  return <html lang="en-GB" data-theme="light"><body>{children}</body></html>;
}
