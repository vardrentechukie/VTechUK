"use client";
import Form from "next/form";
import type { ReactNode } from "react";
/** Applies each tick straight away. Without scripts the button does it. */
export function FilterForm({ to, children }: { to: string; children: ReactNode }) {
  return <Form action={to} scroll={false} onChange={(e) => e.currentTarget.requestSubmit()}>{children}<noscript><button className="btn small">Show</button></noscript></Form>;
}
