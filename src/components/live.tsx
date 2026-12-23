"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** Re-reads the page when something it shows changes. Falls back to every 30 seconds if the live connection is down, and says so. */
export function Live({ topics, show = false }: { topics: readonly string[]; show?: boolean }) {
  const router = useRouter();
  const [up, setUp] = useState(true);
  const wanted = useRef(topics);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let greeted = false;
    const refresh = () => { timer ??= setTimeout(() => { timer = undefined; router.refresh(); }, 250); };
    const source = new EventSource("/api/stream");
    source.onmessage = (e) => { setUp(true); if (e.data === "hello") { if (greeted) refresh(); greeted = true; } else if (e.data === "all" || wanted.current.includes(e.data)) refresh(); };
    source.onerror = () => setUp(false);
    const slow = setInterval(() => { if (source.readyState !== EventSource.OPEN) refresh(); }, 30_000);
    return () => { source.close(); clearInterval(slow); clearTimeout(timer); };
  }, [router]);
  return show ? <span className={`signal ${up ? "" : "off"}`} role="status">{up ? "Live" : "Live updates lost. Checking every 30 seconds."}</span> : null;
}
export function NavLink({ href, label, tint, count, also }: { href: string; label: string; tint: string; count?: number; also?: string }) {
  const path = usePathname();
  const here = path === href || (href !== "/office" && href !== "/platform" && path.startsWith(`${href}/`)) || (also && path.startsWith(also));
  return <a className={`nav m-${tint}`} href={href} aria-current={here ? "page" : undefined}>{label}{!!count && <span className="count" aria-label={`${count} new`}>{count > 99 ? "99+" : count}</span>}</a>;
}
export function MenuToggle() {
  return <button type="button" className="btn quiet small menu-toggle" aria-label="Menu" onClick={(e) => e.currentTarget.closest(".side")?.classList.toggle("open")}>Menu</button>;
}
export function SignOut({ person }: { person?: string }) {
  const [asking, setAsking] = useState(0);
  async function leave(sure = false) {
    if (person && !sure) {
      const { waiting } = await import("@/lib/outbox");
      const n = (await waiting(person).catch(() => [])).length;
      if (n) return setAsking(n);
    }
    navigator.serviceWorker?.controller?.postMessage("forget");
    for (const key of Object.keys(localStorage)) if (key.startsWith("vardren.") && !key.startsWith("vardren.org")) localStorage.removeItem(key);
    await fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
    location.href = "/login";
  }
  if (asking) return <div className="note stack" style={{ gap: 10 }}><p>{asking} {asking === 1 ? "entry has" : "entries have"} not been sent. {asking === 1 ? "It stays" : "They stay"} on this phone and will only send when you sign in here again.</p><div className="row"><button className="btn small" onClick={() => leave(true)}>Sign out anyway</button><button className="btn quiet small" onClick={() => setAsking(0)}>Stay signed in</button></div></div>;
  return <button type="button" className="btn quiet small" onClick={() => leave()}>Sign out</button>;
}
export function PushButton({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState("");
  async function on() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState("This browser cannot show alerts. On an iPhone, add Vardren to your home screen first.");
    if ((await Notification.requestPermission()) !== "granted") return setState("Alerts are blocked in your browser settings.");
    const { act } = await import("@/lib/client");
    const worker = await navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready);
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => null);
    const reply = subscription && await act("me.push", { subscription: subscription.toJSON() });
    setState(reply?.ok ? "Alerts are on for this device." : "Alerts could not be switched on. Try again.");
  }
  return <div className="row"><button type="button" className="btn quiet small" onClick={on}>Turn on alerts</button>{state && <span className="small" role="status">{state}</span>}</div>;
}
