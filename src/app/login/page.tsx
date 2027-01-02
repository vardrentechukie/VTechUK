import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { devMode } from "@/server/identity";
import { setting } from "@/server/google";
import { Footprints, MapPin, ShieldCheck, Siren, Timer, UserCheck } from "lucide-react";
import { SignIn } from "./sign-in";
import { notFound } from "next/navigation";
import { hostTenant } from "@/server/tenant/current-tenant";

export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Sign in" };
export const dynamic = "force-dynamic";
/** Settings are read when the page is served, so one built image runs in every environment. */
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; platform?: string; changed?: string }> }) {
  const q = await searchParams;
  const surface = process.env.SURFACE ?? "company";
  const tenant = await hostTenant();
  if (tenant && tenant.kind !== "tenant") notFound();
  const platform = !tenant && (surface === "platform" || (surface === "all" && !!q.platform));
  const chips = platform ? [["Every company", ShieldCheck], ["Addresses and domains", MapPin], ["Support codes", UserCheck]] as const
    : [["Prove every patrol", Footprints], ["Lone-worker check-ins", Timer], ["Incidents in minutes", Siren], ["Shifts that add up", UserCheck], ["Every site, one place", MapPin]] as const;
  return <main className="gate welcome"><div className="entry">
    <section className="hello" aria-label={brand.name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="mark" src={brand.assets.wordmark} alt={brand.name} width={136} />
      <div className="hello-words"><p className="display" aria-hidden>{platform ? <>Run <em>every company</em> from here</> : <>Let&rsquo;s make <em>every shift</em> safer</>}</p><p className="lede">{platform ? "The Vardren platform console." : "No paper. Only proof."}</p></div>
      <ul className="chips" aria-hidden>{chips.map(([text, Icon], i) => <li key={i} className={i % 3 === 1 ? "on" : ""}><span className="chipicon"><Icon /></span>{text}</li>)}</ul>
    </section>
    <div className="sheet">
      <SignIn dev={devMode()} platform={platform} changed={q.changed === "1"} next={q.next ?? ""} fixedOrg={tenant?.slug ?? null} googleClientId={setting("GOOGLE_CLIENT_ID") ?? ""} />
      {!platform && <p className="help">In danger now? <a href="tel:999">Call 999</a>. Do not wait to sign in.</p>}
    </div>
  </div></main>;
}
