import type { Metadata } from "next";
import { StaffImport } from "@/components/staff-import";
import { Head } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { setupSteps } from "@/server/import";
export const metadata: Metadata = { title: "Bring in your people" };
export default async function Import() { await orNotFound(setupSteps(await signedIn())); return <><Head title="Bring in your people">Up to 300 at a time. You see every line before anything is saved.</Head><div className="page"><StaffImport /></div></>; }
