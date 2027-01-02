import { LandingPage, metaFor } from "@/components/marketing";
import { pageAt } from "@/domain/seo";
const p = pageAt("/guides/era-2025-day-1-ssp-for-security-companies")!;
export const metadata = metaFor(p.path, p.title, p.description);
export default function Page() { return <LandingPage path={p.path} />; }
