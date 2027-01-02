import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { brand } from "@/config/brand";
import { legal } from "@/config/legal";
import { facilitiesIncluded, included, price } from "@/config/plans";
import { StartForm } from "@/components/start-form";
import { pounds } from "@/components/ui";
import { startOpen } from "@/server/signup";
export const metadata: Metadata = { title: { absolute: "Get Vardren: Security and FM Software for the UK" }, description: "Ask for a Vardren account for your security or facilities management company. Tell us about your officers and sites, and we will be in touch.", alternates: { canonical: "/start" }, robots: { index: true, follow: true } };
export const dynamic = "force-dynamic";
export default function Start() {
  if (!startOpen()) notFound();
  return <main className="reading wide">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={brand.assets.wordmark} alt={brand.name} width={136} /><h1>Prove every shift, patrol and incident</h1><p>One system for UK security companies: the rota, the officer’s phone, the control room, and what your client sees.</p>
    <div className="split"><StartForm privacyPublished={!!legal} /><section className="panel stack"><h2>{price ? `${pounds(price.perOfficerPence)} an officer a month` : "What it costs"}</h2><p>{price ? `From ${pounds(price.minimumPence)} a month, before VAT.${price.trialDays ? ` Free for the first ${price.trialDays} days.` : ""}` : "It depends on how many officers you have. Tell us, and we will send you a price."}</p><ul>{included.map((x) => <li key={x}>{x}</li>)}</ul><h3>With facilities management</h3><p className="small muted">{brand.bundles.securityFm}</p><ul>{facilitiesIncluded.map((x) => <li key={x}>{x}</li>)}</ul></section></div></main>;
}
