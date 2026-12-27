"use client";
import { usePathname } from "next/navigation";
export default function ErrorPage({ reset }: { reset: () => void }) {
  const outside = /^\/(client|share)(\/|$)/.test(usePathname() ?? "");
  return <main className="page"><div className="panel stack"><h1>This page did not load</h1><p>Nothing you have saved is lost. Try again.{outside ? " If it keeps happening, contact the company that sent you this page." : " If it keeps happening, tell your administrator."}</p><div><button className="btn" onClick={reset}>Try again</button></div></div></main>;
}
