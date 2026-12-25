/** What Vardren costs. Left empty until a price is decided: the page then says to ask, and nothing guesses. */
export type Price = { perOfficerPence: number; minimumPence: number; trialDays: number };
export const price: Price | null = null;
export const included = ["Rota, attendance and working-time checks", "Officer app that works without signal", "Incidents, evidence and patrols", "Lone-worker checks and calls for help", "Licences, screening and right to work", "Client reports, client logins and invoices", "Pay, ready for your payroll provider"];
