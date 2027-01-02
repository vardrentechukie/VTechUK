import { redirect } from "next/navigation";
import { signedIn } from "@/server/principal";
export const metadata = { robots: { index: false, follow: false } };
export default async function Go({ params }: { params: Promise<{ id: string }> }) {
  redirect(`${(await signedIn()).role === "officer" ? "/field" : "/office"}/messages/${(await params).id}`);
}
