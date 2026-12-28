import { notFound } from "next/navigation";
import { brand } from "@/config/brand";
import { legal, type LegalEntity } from "@/config/legal";
import type { LegalText } from "@/domain/legal";
/** Not there at all until the company behind it is named and the wording is approved. */
export function LegalPage({ of }: { of: (c: LegalEntity) => LegalText }) {
  if (!legal) notFound();
  const t = of(legal);
  return <main className="reading">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={brand.assets.wordmarkReverse} alt={brand.name} width={136} /><h1>{t.title}</h1><p>{t.intro}</p>{t.sections.map((s) => <section key={s.h}><h2>{s.h}</h2>{s.p.map((p) => <p key={p}>{p}</p>)}</section>)}<p className="row small"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/data-processing">Data processing</a><a href="/login">Sign in</a></p></main>;
}
