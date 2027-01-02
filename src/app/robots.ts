import type { MetadataRoute } from "next";
import { robotsFor } from "@/domain/seo";
import { hostTenant } from "@/server/tenant/current-tenant";
export const dynamic = "force-dynamic";
/** What search engines may crawl. The platform console and every company's own address disallow everything. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  return (await hostTenant()) ? { rules: [{ userAgent: "*", disallow: "/" }] } : robotsFor(process.env);
}
