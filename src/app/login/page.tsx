import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { devMode } from "@/server/identity";
import { SignIn } from "./sign-in";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";
/** Settings are read when the page is served, so one built image runs in every environment. The web API key is public by design. */
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; platform?: string }> }) {
  const q = await searchParams;
  const surface = process.env.SURFACE ?? "company";
  return <main className="doorway"><div className="hello">
    <h1>{brand.tagline}</h1><p>{brand.positioning}</p></div>
    <div className="in"><div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={brand.assets.wordmark} alt={brand.name} /><SignIn dev={devMode()} platform={surface === "platform" || (surface === "all" && !!q.platform)} next={q.next ?? ""} config={{ apiKey: process.env.FIREBASE_WEB_API_KEY ?? "", authDomain: process.env.FIREBASE_AUTH_DOMAIN ?? "", projectId: process.env.GCP_PROJECT_ID ?? "", emulator: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "" }} /></div></div></main>;
}
