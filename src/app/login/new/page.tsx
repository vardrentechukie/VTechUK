import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { Choose } from "./choose";
export const metadata: Metadata = { title: "Choose your password", robots: { index: false } };
export const dynamic = "force-dynamic";
export default function NewPassword() {
  return <main className="gate night"><div className="entry"><div className="sheet">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="mark" src={brand.assets.wordmarkReverse} alt={brand.name} width={136} /><Choose /></div></div></main>;
}
