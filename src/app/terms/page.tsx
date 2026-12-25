import { LegalPage } from "@/components/legal-page";
import { terms } from "@/domain/legal";
export const metadata = { title: "Terms" };
export const dynamic = "force-dynamic";
export default function Page() { return <LegalPage of={terms} />; }
