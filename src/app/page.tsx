import { redirect } from "next/navigation";
import { homeFor, signedIn } from "@/server/principal";
export default async function Home() {
  if (process.env.SURFACE === "platform") redirect("/platform");
  redirect(homeFor((await signedIn()).role));
}
