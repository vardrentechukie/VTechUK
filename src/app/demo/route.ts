import { redirect } from "next/navigation";
import { startOpen } from "@/server/signup";
export const dynamic = "force-dynamic";
/** "Book a demo", decided when clicked: a booking link if one is set, sign-up when it is open, otherwise an email to sales. */
export function GET() {
  redirect(process.env.DEMO_BOOKING_URL || (startOpen() ? "/start" : "mailto:sales@vardren.co.uk?subject=Vardren%20demo"));
}
