import type { MetadataRoute } from "next";
import { legal } from "@/config/legal";
import { sitemapFor } from "@/domain/seo";
import { hostTenant } from "@/server/tenant/current-tenant";
export const dynamic = "force-dynamic";
/** Public pages only, and only on Vardren's own address. Legal pages and sign-up join once the company's legal details are published. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return (await hostTenant()) ? [] : sitemapFor(process.env, legal !== null);
}
