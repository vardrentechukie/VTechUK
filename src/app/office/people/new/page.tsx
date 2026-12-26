import type { Metadata } from "next";
import { PersonWizard } from "@/components/person-wizard";
import { Head } from "@/components/ui";
import { localParts } from "@/domain/time";
import { orNotFound } from "@/server/page";
import { personChoices } from "@/server/people";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Add a person" };
export default async function NewPerson() {
  const p = await signedIn(), choices = await orNotFound(personChoices(p));
  return <><Head title="Add a person" actions={<a className="btn quiet" href="/office/people">Cancel</a>}>Nothing is saved until the last step. Only their name and email are needed.</Head><div className="page"><PersonWizard choices={choices} today={localParts(new Date()).date} /></div></>;
}
