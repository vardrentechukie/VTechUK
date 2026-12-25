/**
 * Who Vardren is in law. The privacy notice, the terms and the page for asking for an account stay unpublished until this is filled in and the
 * wording has been approved, because a notice that does not say who is responsible is worse than none.
 */
export type LegalEntity = { name: string; companyNumber: string; address: string; registeredIn: string; privacyEmail: string; icoNumber: string; approvedOn: string };
export const legal: LegalEntity | null = null;
/** What the drafts show in the meantime. */
export const unfilled: LegalEntity = { name: "[registered company name]", companyNumber: "[company number]", address: "[registered office]", registeredIn: "[England and Wales / Scotland / Northern Ireland]", privacyEmail: "[privacy email]", icoNumber: "[ICO registration number]", approvedOn: "[date approved]" };
