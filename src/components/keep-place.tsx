"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
/**
 * On a phone the page itself never moves, only the part between the header and the menu does. Browsers remember how far down a page was,
 * but not a part of one, so this does: going back returns to the same place, and a new page starts at the top.
 */
export function KeepPlace({ of }: { of: string }) {
  const path = usePathname();
  useEffect(() => {
    const box = document.getElementById(of), key = `place ${path}`;
    if (!box) return;
    const back = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward";
    try { if (back && !location.hash) box.scrollTop = Number(sessionStorage.getItem(key) ?? 0); } catch { /* starts at the top */ }
    // A link to a closed section opens it.
    if (location.hash) { const at = document.getElementById(location.hash.slice(1)); if (at instanceof HTMLDetailsElement) { at.open = true; at.scrollIntoView({ block: "start" }); } }
    const strip = document.querySelector<HTMLElement>(".pills"), tab = strip?.querySelector<HTMLElement>("[aria-current]");
    if (strip && tab) strip.scrollLeft = tab.offsetLeft - (strip.clientWidth - tab.clientWidth) / 2;
    const keep = () => { try { sessionStorage.setItem(key, String(box.scrollTop)); } catch { /* nothing to keep it in */ } };
    // iPhones slide the whole screen up for the keyboard and can leave it there afterwards. Only where the window itself is not meant to
    // scroll (the phone layout, where just this part moves): on a desktop the window is the page, and putting it back to the top would
    // throw people off the form they just saved.
    const fixed = () => ["auto", "scroll"].includes(getComputedStyle(box).overflowY) && document.documentElement.scrollHeight <= innerHeight + 2;
    const settle = () => setTimeout(() => { if (fixed() && scrollY > 0 && !document.activeElement?.matches("input, textarea, select")) window.scrollTo(0, 0); }, 60);
    addEventListener("pagehide", keep); document.addEventListener("focusout", settle);
    return () => { keep(); removeEventListener("pagehide", keep); document.removeEventListener("focusout", settle); };
  }, [of, path]);
  return null;
}
