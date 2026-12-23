/** Hourly minimums in pence, by the date they start. A new rate applies from the first pay period that begins on or after it. Check gov.uk each spring and add a line. */
export const wageRates = [
  { from: "2025-04-01", adult: 1221, under21: 1000 },
  { from: "2026-04-01", adult: 1271, under21: 1085 },
  // Announced in the October 2026 Budget. Confirm once the regulations are made.
  { from: "2027-04-01", adult: 1321, under21: 1127 },
] as const;
export const wageRatesOn = (periodStart: string) => [...wageRates].reverse().find((r) => r.from <= periodStart) ?? null;
/** Holiday that irregular-hours workers build up in a pay period: 12.07% of hours worked, to the nearest hour, half an hour rounding up. */
export const holidayHours = (workedMinutes: number) => Math.floor((workedMinutes * 1207 + 300_000) / 600_000);
