import type { Metadata } from "next";
import { localParts } from "@/domain/time";
import { BillTable } from "@/components/bills";
import { Head, Panel, pounds } from "@/components/ui";
import { platformSignedIn } from "@/server/principal";
import { bills } from "@/server/vardren";
export const metadata: Metadata = { title: "Invoices" };
export default async function Invoices() {
  await platformSignedIn();
  const list = await bills(), today = localParts(new Date()).date, owed = list.filter((b) => b.status === "issued"), late = owed.filter((b) => b.due_on! < today);
  return <><Head title="Invoices">{owed.length ? `${pounds(owed.reduce((n, b) => n + b.total_pence, 0))} owed on ${owed.length} invoice${owed.length === 1 ? "" : "s"}${late.length ? `, ${late.length} overdue` : ""}.` : "Nobody owes you anything."} To send one, open the organisation.</Head><div className="page"><Panel flush><BillTable list={list} today={today} platform named /></Panel></div></>;
}
