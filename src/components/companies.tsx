"use client";
import { ArrowUpRight, Building2, X } from "lucide-react";
import { useEffect, useState } from "react";

type Company = { slug: string; name: string; url: string; seen: number };
const cookie = "vardren_companies";
/**
 * Kept in a cookie shared by every company address under the Vardren domain (harbour.vardren.co.uk, northfield.vardren.co.uk), because each
 * address has its own browser storage. It holds only company names and addresses, and only Vardren's own pages run on those addresses.
 */
function read(): Company[] {
  try {
    const raw = document.cookie.split("; ").find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1);
    const v = raw ? JSON.parse(decodeURIComponent(raw)) : [];
    return Array.isArray(v) ? v.filter((c) => c && typeof c.url === "string" && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(c.url) && typeof c.name === "string") : [];
  } catch { return []; }
}
function write(list: Company[], root: string) {
  const value = encodeURIComponent(JSON.stringify(list.slice(0, 8).map((c) => ({ ...c, name: c.name.slice(0, 60) }))));
  document.cookie = `${cookie}=${value}; domain=.${root}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

/**
 * The other Vardren companies this person has signed in to on this phone, for officers who work for more than one.
 * Each company keeps its own account and its own address, and nothing about one company is ever asked of another:
 * the list lives only on this device. Signing in to each one once, with a passkey, makes switching a tap.
 */
export function Companies({ here, root }: { /** This company, when it is on its own address. */ here: { slug: string; name: string; url: string } | null; /** The shared Vardren domain, when this address is under it. */ root: string | null }) {
  const [others, setOthers] = useState<Company[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      let list = root ? read() : [];
      if (here && root) { list = [{ ...here, seen: Date.now() }, ...list.filter((c) => c.url !== here.url)]; write(list, root); }
      setOthers(list.filter((c) => c.url !== here?.url));
    }, 0);
    return () => clearTimeout(t);
  }, [here]);
  if (others === null || !here) return null;
  const forget = (url: string) => { const list = read().filter((c) => c.url !== url); if (root) write(list, root); setOthers(list.filter((c) => c.url !== here.url)); };
  return <section className="panel flush companies"><h2>Your companies</h2>
    <ul className="list">
      <li><span className="co"><Building2 aria-hidden /><span><strong>{here.name}</strong><span className="small muted" style={{ display: "block" }}>You are here</span></span></span></li>
      {others.map((c) => <li key={c.url}><a className="co" href={`${c.url}/field`}><Building2 aria-hidden /><span><strong>{c.name}</strong><span className="small muted" style={{ display: "block" }}>{new URL(c.url).host}</span></span><ArrowUpRight aria-hidden className="go" /></a><button type="button" className="iconbtn" aria-label={`Remove ${c.name} from this phone`} onClick={() => forget(c.url)}><X aria-hidden /></button></li>)}
    </ul>
    <p className="small muted" style={{ padding: "0 20px 16px" }}>{others.length ? "Each company has its own sign-in. A passkey makes switching quick." : root ? "Work for another company that uses Vardren? Sign in on its address on this phone and it appears here, so you can switch in one tap." : "Companies you use on other Vardren addresses are not shown on this company’s own web address."}</p>
  </section>;
}
