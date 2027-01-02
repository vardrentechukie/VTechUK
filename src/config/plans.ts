/** What Vardren costs. Left empty until a price is decided: the page then says to ask, and nothing guesses. */
export type Price = { perOfficerPence: number; minimumPence: number; trialDays: number };
export const price: Price | null = null;
/** With the facilities management module. */
export const facilitiesIncluded = ["Martyn's Law tiers and readiness steps, site by site", "Statutory PPM with SFG20-aligned intervals", "Permits to work gated on insurance, RAMS and ACS", "Contractor RAMS with two-person review", "Asbestos, COSHH, Legionella and F-Gas registers", "Building Safety Act golden thread for higher-risk buildings", "Asset register with QR labels", "Work orders with P1 to P4 deadlines", "Client portal compliance view and fault reporting"];
export const included = ["Day-one sick pay and Employment Rights Act 2025 shift notice records", "Rota, attendance and working-time checks", "Officer app that works without signal", "Incidents, evidence and patrols", "Lone-worker checks and calls for help", "Licences, screening and right to work", "Client reports, client logins and invoices", "Pay, ready for your payroll provider"];
