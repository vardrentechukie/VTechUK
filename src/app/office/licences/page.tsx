import type { Metadata } from "next";
import { recheckDays } from "@/domain/licence-check";
import { LicenceDesk } from "@/components/licence-desk";
import { Head } from "@/components/ui";
import { licenceBoard } from "@/server/licences";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Licence checks" };
export default async function Licences() { const p = await signedIn(), rows = await orNotFound(licenceBoard(p)), days = recheckDays(p.settings); return <><Head title="Licence checks">Every SIA licence, checked again every {days} days. A licence can be suspended long before it expires.</Head><div className="page"><LicenceDesk rows={rows} days={days} /></div></>; }
