"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="page"><div className="panel stack"><h1>This page did not load</h1><p>Nothing you have saved is lost. Try again, and if it keeps happening tell your administrator.</p><div><button className="btn" onClick={reset}>Try again</button></div></div></main>;
}
