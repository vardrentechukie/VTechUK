import type { Metadata, Viewport } from "next";
import "../styles/tokens.css";
import "./globals.css";
import { brand, brandTitle } from "@/config/brand";

export const metadata: Metadata = {
  title: brandTitle,
  description: brand.positioning,
  applicationName: brand.name,
};

export const viewport: Viewport = {
  themeColor: brand.chrome.themeColour,
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
