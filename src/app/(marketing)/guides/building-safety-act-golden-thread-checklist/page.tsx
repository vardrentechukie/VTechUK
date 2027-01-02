import { LandingPage, metaFor } from "@/components/marketing";
import { pageAt } from "@/domain/seo";
const p = pageAt("/guides/building-safety-act-golden-thread-checklist")!;
export const metadata = metaFor(p.path, p.title, p.description);
export default function Page() { return <LandingPage path={p.path} />; }
