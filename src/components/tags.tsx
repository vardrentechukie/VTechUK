"use client";
import { useState } from "react";
type Writer = { write(message: { records: { recordType: string; data: string }[] }): Promise<void> };
/** Writes the same text as the printed code to a blank NFC tag. Only Chrome on Android can do this. */
export function WriteTag({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  async function go() {
    const Reader = (window as { NDEFReader?: new () => Writer }).NDEFReader;
    if (!Reader) return setSaid("Open this page in Chrome on an Android phone to write tags.");
    setSaid("Hold a blank tag against the phone.");
    try { await new Reader().write({ records: [{ recordType: "text", data: text }] }); setSaid("Written."); } catch { setSaid("The tag was not written. Try again."); }
  }
  return <div className="no-print"><button type="button" className="btn quiet small" onClick={go}>Write to a tag</button>{said && <p className="small" role="status">{said}</p>}</div>;
}
export const PrintButton = ({ label = "Print" }: { label?: string }) => <button type="button" className="btn" onClick={() => window.print()}>{label}</button>;
