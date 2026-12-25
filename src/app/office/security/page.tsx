import { Security } from "@/components/security";
import { Head } from "@/components/ui";
import { meOf } from "@/server/passwords";
import { signedIn } from "@/server/principal";
import { securityView } from "@/server/security-view";
export default async function OfficeSecurity() {
  const p = await signedIn();
  return <><Head title="Your sign-in">{p.email}</Head><div className="page"><Security view={await securityView(meOf(p))} /></div></>;
}
