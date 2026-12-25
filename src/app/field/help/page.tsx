import { HelpList } from "@/components/help";
import { signedIn } from "@/server/principal";
export default async function Help() { await signedIn(); return <><h1>Help</h1><HelpList where="field" /></>; }
