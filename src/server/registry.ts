import "server-only";
import { z } from "zod";
import { action, type Action } from "./action";
import { adminActions } from "./admin";
import { chatActions } from "./chat";
import { clientActions } from "./clients";
import { importActions, setupActions } from "./import";
import { incidentActions } from "./incidents";
import { invoiceActions } from "./invoices";
import { licenceActions } from "./licences";
import { retentionActions } from "./retention";
import { evidenceActions } from "./evidence";
import { payrollActions } from "./payroll";
import { recordActions } from "./records";
import { reportActions } from "./reports";
import { peopleActions } from "./people";
import { registerActions } from "./registers";
import { rosterActions } from "./roster";
import { shiftActions } from "./shifts";
import { formActions } from "./forms";
import { recruitActions } from "./recruit";
import { vettingActions } from "./vetting";
import { fmActions } from "./fm";
import { dataProtectionActions } from "./data-protection";
import { tupeActions } from "./tupe";
import { payExceptionActions } from "./pay-exception";
import { assistActions } from "./assist";

const mine = {
  "me.readAll": action(z.object({}), async ({ p, db }) => { await db.query("update notifications set read_at = now() where person_id = $1 and read_at is null", [p.id]); }),
  "me.push": action(z.object({ subscription: z.object({ endpoint: z.url({ protocol: /^https$/ }).max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }) }), async ({ p, db }, { subscription }) => {
    await db.query("delete from push_subscriptions where endpoint = $1", [subscription.endpoint]);
    await db.query("insert into push_subscriptions (endpoint, organisation_id, person_id, subscription) values ($1, $2, $3, $4)", [subscription.endpoint, p.organisationId, p.id, JSON.stringify(subscription)]);
  }),
};
/** Every change the company application can make, in one place. */
export const actions: Record<string, Action> = { ...formActions, ...recruitActions, ...vettingActions, ...assistActions, ...fmActions, ...dataProtectionActions, ...tupeActions, ...payExceptionActions, ...recordActions, ...incidentActions, ...registerActions, ...rosterActions, ...shiftActions, ...evidenceActions, ...chatActions, ...payrollActions, ...reportActions, ...adminActions, ...peopleActions, ...importActions, ...setupActions, ...licenceActions, ...invoiceActions, ...clientActions, ...retentionActions, ...mine };
