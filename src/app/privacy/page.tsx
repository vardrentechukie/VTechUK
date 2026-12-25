import { LegalPage } from "@/components/legal-page";
import { privacyNotice } from "@/domain/legal";
export const metadata = { title: "Privacy" };
export const dynamic = "force-dynamic";
export default function Page() { return <LegalPage of={privacyNotice} />; }
