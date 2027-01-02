import type { Metadata } from "next";
import { ApplyForm } from "@/components/apply-form";
import { applyPage } from "@/server/recruit";
import { organisationForRequest } from "@/server/tenant/current-tenant";
export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Apply for a job", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
/** A company's public job application page, on its own Vardren address (or with ?org= its company code). */
export default async function Apply({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, sent = (q.org ?? "").slice(0, 60) || null, slug = await organisationForRequest(sent).catch(() => null), page = slug ? await applyPage(slug) : null;
  return <main className="doorway"><div className="hello"><h1>{page ? `Work for ${page.name}` : "Apply for a job"}</h1>{page?.intro && <p className="pre">{page.intro}</p>}</div><div className="in">
    {!page ? <p>This link does not lead to a company. Check the address you were given.</p> : !page.open ? <p>{page.name} is not taking applications online at the moment.</p> : <ApplyForm org={sent} company={page.name} roles={page.roles} />}
  </div></main>;
}
