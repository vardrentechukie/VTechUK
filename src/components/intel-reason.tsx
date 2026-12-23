import { ActionForm } from "./form";
import { Panel } from "./ui";
export const IntelReason = ({ children }: { children?: React.ReactNode }) => <Panel><div className="stack" style={{ maxWidth: 620 }}>{children}<p>Intelligence opens for 30 minutes once you say why you need it. Your reason, each search and each entry you open are kept in the audit trail.</p><ActionForm target={{ action: "intel.open" }} submit="Open intelligence" saved="Open" fields={[{ name: "reason", label: "Why do you need it?", type: "long", required: true }]} /></div></Panel>;
