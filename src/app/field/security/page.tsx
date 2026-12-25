import { Security } from "@/components/security";
import { meOf } from "@/server/passwords";
import { signedIn } from "@/server/principal";
import { securityView } from "@/server/security-view";
export default async function FieldSecurity() {
  return <><h1>Your sign-in</h1><Security view={await securityView(meOf(await signedIn()))} /></>;
}
