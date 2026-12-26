/**
 * Who Vardren is in law. This is kept in the database and filled in from the platform console, because the code is public. The privacy notice, the
 * terms and the page for asking for an account stay unpublished until it is there and the wording has been approved.
 */
export type LegalEntity = { owner_name: string; trading_name: string; address: string; privacy_email: string; support_email: string; ico_number: string; law: string; vat_number: string; approved_at: Date | null };
