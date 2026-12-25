import type { Metadata } from "next";
import { RotaBuilder } from "@/components/rota-builder";
import { Head } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { editorChoices, today } from "../shared";
export const metadata: Metadata = { title: "Build a rota" };
export default async function Build() {
  const p = await signedIn(), { editor, patterns } = await orNotFound(editorChoices(p));
  return <><Head title="Build a rota">Choose a pattern, see every shift it makes, and save them all at once.</Head><div className="page"><RotaBuilder choices={editor} patterns={patterns} today={today()} seesPay={p.can("payroll.manage") && p.has("payroll")} /></div></>;
}
