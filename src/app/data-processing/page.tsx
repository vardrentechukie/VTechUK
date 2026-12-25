import { LegalPage } from "@/components/legal-page";
import { processing } from "@/domain/legal";
export const metadata = { title: "Data processing" };
export const dynamic = "force-dynamic";
export default function Page() { return <LegalPage of={processing} />; }
