import { Security } from "@/components/security";
import { Head } from "@/components/ui";
import { meOfPlatform } from "@/server/passwords";
import { platformSignedIn } from "@/server/principal";
import { securityView } from "@/server/security-view";
export default async function PlatformSecurity() {
  const a = await platformSignedIn();
  return <><Head title="Your sign-in">{a.email}</Head><div className="page"><Security platform view={await securityView(meOfPlatform(a))} /></div></>;
}
