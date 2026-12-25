/** What a password must not be. Length matters most, so there are no rules about symbols or capitals, and it never has to be changed on a schedule. */
export const shortest = 12, longest = 128;
export function passwordProblem(password: string, about: string[] = []): string | null {
  if (password.length < shortest) return `Use at least ${shortest} characters`;
  if (password.length > longest) return `Use ${longest} characters or fewer`;
  if (password !== password.trim()) return "Take out the space at the start or end";
  if (new Set(password.toLowerCase()).size < 5) return "Use a less repetitive password";
  const plain = password.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/^(0?123456789\d*|(abc|qwerty|password|letmein|welcome)[a-z]*\d*)$/.test(plain)) return "That is one of the first passwords an attacker would try";
  // Names, the email address and the company may be part of it, but not most of it.
  for (const word of ["vardren", ...about.flatMap((a) => a.toLowerCase().split(/[^a-z0-9]+/))]) if (word.length > 3 && plain.includes(word) && plain.replaceAll(word, "").length < 8) return "Do not build it from your name, email or company";
  return null;
}
