import "server-only";
import { logError } from "./log";
import { z } from "zod";
import { limit } from "./action";
import { appPool } from "./db";
import { HttpError } from "./errors";
import { sendLetter } from "./mail";
import { published } from "./vardren";
import { contactEmail, signupOpen } from "./site";
export const startOpen = async () => signupOpen() && (await published()) !== null;
export const signupInput = z.object({ company: z.string().trim().min(2, "Enter your company’s name").max(160), name: z.string().trim().min(2, "Enter your name").max(120), email: z.email("Enter your work email").max(254).transform((e) => e.toLowerCase()), phone: z.string().trim().max(24).regex(/^[+0-9 ()-]*$/, "Enter a phone number").default(""), officers: z.coerce.number("Enter how many officers you have").int().min(1, "Enter how many officers you have").max(100_000), message: z.string().trim().max(1000).default(""), /** Hidden from people. Only a machine fills it in. */ website: z.string().max(200).default("") });
/** A request, not an account. The company service is not able to create a company, so a person at Vardren always does. */
export async function askForAccount(i: z.output<typeof signupInput>, ip: string): Promise<void> {
  if (!(await startOpen())) throw new HttpError(404, "This is not open yet");
  await limit(`signup:${ip}`, 5, 3600);
  await limit("signup:all", 200, 86_400);
  if (i.website) return;
  await appPool().query("insert into signup_requests (company, name, email, phone, officers, message) values ($1, $2, $3, $4, $5, $6)", [i.company, i.name, i.email, i.phone, i.officers, i.message]);
  const to = await contactEmail();
  if (to) await sendLetter(to, { subject: "Someone has asked for a Vardren account", kind: "New enquiry", text: "Open the platform console to see who, and to set them up.", facts: [["Officers", String(i.officers)]], action: "Open the console", link: process.env.PLATFORM_URL ?? process.env.PUBLIC_URL ?? "" }).catch((error) => logError("nobody was told of a new enquiry", error));
}
