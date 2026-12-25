import type { Metadata } from "next";
import { HelpList } from "@/components/help";
import { Head } from "@/components/ui";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Help" };
export default async function Help() { const p = await signedIn(); return <><Head title="Help" actions={p.can("admin.manage") && <a className="btn quiet" href="/office/setup">Get started</a>}>If a button is missing, it is usually because your role does not include it.</Head><div className="page" style={{ maxWidth: 860, marginInline: 0 }}><HelpList where="office" /></div></>; }
