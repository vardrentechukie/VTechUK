import { LandingPage, metaFor } from "@/components/marketing";
import { pageAt } from "@/domain/seo";
const p = pageAt("/lone-worker-security-app")!;
export const metadata = metaFor(p.path, p.title, p.description);
export default function Page() { return <LandingPage path={p.path} />; }
