import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { vatRates } from "@/domain/invoice";
import { ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { sellerOf } from "@/server/invoices";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Invoice settings" };
export default async function InvoiceSettings() {
  const p = await signedIn(); if (!p.can("admin.manage") || !p.has("clients")) notFound();
  const s = sellerOf(p.settings, p.organisationName);
  return <><Head title="Invoice settings">What every new invoice says about your company. Invoices already issued do not change.</Head><div className="page"><Panel><ActionForm two target={{ action: "invoice.settings" }} submit="Save" fields={[{ name: "name", label: "Company name on invoices", required: true, value: s.name }, { name: "companyNumber", label: "Company number", value: s.companyNumber }, { name: "address", label: "Address", type: "long", required: true, value: s.address }, { name: "vat", label: "VAT you normally charge", type: "select", required: true, value: s.vat, options: vatRates.map(([value, label]) => ({ value, label })), hint: "Ask your accountant if you are not sure." }, { name: "vatNumber", label: "VAT number", value: s.vatNumber }, { name: "payment", label: "How to pay you", type: "long", value: s.payment, hint: "Printed on each invoice. If this changes, the other administrators are told." }, { name: "email", label: "Email for invoice questions", type: "email", value: s.email }, { name: "days", label: "Days to pay", type: "number", required: true, value: String(s.days) }, { name: "prefix", label: "Start of each number", value: s.prefix, hint: "For example INV- gives INV-0001." }, { name: "account", label: "Xero sales account", value: s.account, hint: "Usually 200." }]} /></Panel></div></>;
}
