import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { devMode } from "@/server/identity";
import { published } from "@/server/vardren";
import { setting } from "@/server/google";
import { SitePlan } from "./site-plan";
import { SignIn } from "./sign-in";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";
/** Settings are read when the page is served, so one built image runs in every environment. */
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; platform?: string; changed?: string }> }) {
  const q = await searchParams, own = await published();
  const surface = process.env.SURFACE ?? "company";
  const platform = surface === "platform" || (surface === "all" && !!q.platform);
  return <main className={`gate ${platform ? "night" : ""}`}><div className="entry">
    <div className="sheet">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="mark" src={brand.assets.wordmark} alt={brand.name} width={136} />
      <SignIn dev={devMode()} platform={platform} changed={q.changed === "1"} next={q.next ?? ""} googleClientId={setting("GOOGLE_CLIENT_ID") ?? ""} />
      {!platform && <p className="help">In danger now? <a href="tel:999">Call 999</a>. Do not wait to sign in.</p>}
      {!platform && own && <p className="help row"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></p>}
    </div>
    {!platform && <div className="scene"><SitePlan /><p>{brand.positioning}</p></div>}
  </div></main>;
}
