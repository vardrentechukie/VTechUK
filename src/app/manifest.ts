import type { MetadataRoute } from "next";
import { brand } from "@/config/brand";
export default function manifest(): MetadataRoute.Manifest {
  return { id: "/", name: brand.name, short_name: brand.name, start_url: "/", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: brand.chrome.themeColour, lang: "en-GB",
    icons: [{ src: brand.assets.icon192, sizes: "192x192", type: "image/png" }, { src: brand.assets.icon512, sizes: "512x512", type: "image/png" }, { src: brand.assets.iconMaskable192, sizes: "192x192", type: "image/png", purpose: "maskable" }, { src: brand.assets.iconMaskable, sizes: "512x512", type: "image/png", purpose: "maskable" }] };
}
