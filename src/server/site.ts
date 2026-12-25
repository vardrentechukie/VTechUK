import "server-only";
import { setting } from "./google";
/** Where customers write for help. Shown nowhere until it is set. */
export const contactEmail = () => setting("CONTACT_EMAIL") ?? null;
/** The page for asking for an account is closed until someone decides to open it, and never opens without a published privacy notice. */
export const signupOpen = () => process.env.SIGNUP_OPEN === "1";
