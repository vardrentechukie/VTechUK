/**
 * Step definitions and validation helpers for the multistep sign-in screens. There is no public sign-up: accounts come from an invitation.
 * Pure functions so the same rules are tested and used by the UI. The server still validates everything again.
 */

export const signInSteps = ["email", "password"] as const;
export type SignInStep = (typeof signInSteps)[number];

export const emailProblem = (email: string): string | null => {
  const value = email.trim();
  return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 254 ? "Enter a valid work email address." : null;
};

/** The password rules the server enforces (12–128 characters), shown as a checklist while typing. */
export function passwordChecks(password: string, again?: string) {
  return [
    { id: "length", label: "At least 12 characters", ok: password.length >= 12 },
    { id: "max", label: "No more than 128 characters", ok: password.length <= 128 },
    ...(again === undefined ? [] : [{ id: "match", label: "Both passwords match", ok: password.length > 0 && password === again }]),
  ];
}

/** Lower-case letters, numbers and single hyphens, as the organisation code must be. */
export function slugify(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
}

/** A short site code from a site name: initials for several words, the first letters for one word. */
export function suggestSiteCode(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const code = words.length === 1 ? words[0].slice(0, 4) : words.map((word) => word[0]).join("").slice(0, 6);
  return code.length >= 2 ? code : words[0].slice(0, 3);
}
