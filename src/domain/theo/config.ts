/**
 * Theo's runtime configuration, resolved from environment variables. Pure, so it can be tested.
 *
 * Data modes:
 *  - off:       Theo is unavailable. This is the default.
 *  - synthetic: development and test use with made-up data.
 *  - live:      real customer data. Only for organisations named in THEO_ENABLED_ORGS or switched on one by one in the Platform Console, and only once
 *               THEO_TERMS_CONFIRMED=true records that Vardren has checked the provider's data terms, retention and UK/EU processing
 *               (see docs/architecture/theo-go-live.md for the questions). Live mode is never on by default.
 */
export type TheoProvider = "cerebras";
export const reasoningEfforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof reasoningEfforts)[number];
export type TheoDataMode = "off" | "synthetic" | "live";

export type TheoLimits = {
  /** Messages one person may send in a rolling hour. */
  messagesPerUserPerHour: number;
  /** Tokens (input + output) one person may use in a rolling 24 hours. */
  tokensPerUserPerDay: number;
  /** Tokens a company may use in a rolling 24 hours. */
  tokensPerOrgPerDay: number;
  /** Optional cap on a company's spend in a rolling 24 hours, in millionths of a pound. 0 means no cost cap. */
  costMicrosPerOrgPerDay: number;
  maxInputChars: number;
  maxToolRounds: number;
  maxOutputTokens: number;
  /** Cost of a million tokens, in millionths of a pound (integers, so no floating-point money). */
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
};

export type TheoConfig =
  | { ready: false; reason: string; dataMode: TheoDataMode }
  | { ready: true; provider: TheoProvider; dataMode: Exclude<TheoDataMode, "off">; model: string; reasoningEffort?: ReasoningEffort; enabledOrgs: readonly string[] | "all"; limits: TheoLimits; actionTtlMinutes: number };

type Env = Record<string, string | undefined>;
const int = (value: string | undefined, fallback: number, min = 0, max = 1_000_000_000) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveTheoConfig(env: Env = process.env): TheoConfig {
  const mode = (env.THEO_DATA_MODE ?? "off").trim().toLowerCase();
  if (mode !== "synthetic" && mode !== "live") return { ready: false, dataMode: "off", reason: "Theo has not been switched on for your organisation yet." };
  const dataMode = mode;
  const provider = (env.THEO_PROVIDER ?? "cerebras").trim().toLowerCase();
  if (provider !== "cerebras") return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  const model = (env.THEO_MODEL ?? "").trim();
  if (!model || !/^[a-z0-9][a-z0-9._-]{1,80}$/i.test(model)) return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  if (!env.CEREBRAS_API_KEY) return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  // Reasoning effort is optional. "default" (or unset) sends nothing and lets the model use its own default; a value the model does not support is refused by the provider.
  const effortRaw = (env.THEO_REASONING_EFFORT ?? "").trim().toLowerCase();
  if (effortRaw && effortRaw !== "default" && !(reasoningEfforts as readonly string[]).includes(effortRaw)) return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  const reasoningEffort = effortRaw && effortRaw !== "default" ? (effortRaw as ReasoningEffort) : undefined;
  const orgsRaw = (env.THEO_ENABLED_ORGS ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (orgsRaw.some((item) => item !== "*" && !uuidPattern.test(item))) return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  const all = orgsRaw.includes("*");
  if (dataMode === "live") {
    // Live customer data: only once the terms are confirmed, and only for an explicit company list.
    if (env.THEO_TERMS_CONFIRMED !== "true") return { ready: false, dataMode, reason: "Theo has not been switched on for your organisation yet." };
    if (all) return { ready: false, dataMode, reason: "Theo is not configured correctly." };
  }
  const limits: TheoLimits = {
    messagesPerUserPerHour: int(env.THEO_MESSAGES_PER_USER_PER_HOUR, 40, 1, 10_000),
    tokensPerUserPerDay: int(env.THEO_TOKENS_PER_USER_PER_DAY, 300_000, 1_000, 100_000_000),
    tokensPerOrgPerDay: int(env.THEO_TOKENS_PER_ORG_PER_DAY, 2_000_000, 1_000, 1_000_000_000),
    costMicrosPerOrgPerDay: int(env.THEO_COST_MICROS_PER_ORG_PER_DAY, 0, 0, 1_000_000_000_000),
    maxInputChars: int(env.THEO_MAX_INPUT_CHARS, 4000, 100, 20_000),
    maxToolRounds: int(env.THEO_MAX_TOOL_ROUNDS, 5, 1, 8),
    maxOutputTokens: int(env.THEO_MAX_OUTPUT_TOKENS, 2048, 128, 8192),
    inputMicrosPerMillionTokens: int(env.THEO_INPUT_MICROS_PER_MILLION, 0, 0, 1_000_000_000_000),
    outputMicrosPerMillionTokens: int(env.THEO_OUTPUT_MICROS_PER_MILLION, 0, 0, 1_000_000_000_000),
  };
  return { ready: true, provider, dataMode, model, reasoningEffort, enabledOrgs: all ? "all" : orgsRaw, limits, actionTtlMinutes: int(env.THEO_ACTION_TTL_MINUTES, 30, 1, 1440) };
}

/** Whether Theo is on for this company right now, and if not, what to tell the person. */
export function theoAvailability(config: TheoConfig, organizationId: string, switchedOn = false): { enabled: true; config: Extract<TheoConfig, { ready: true }> } | { enabled: false; reason: string } {
  if (!config.ready) return { enabled: false, reason: config.reason };
  // Two ways in: the company is named in THEO_ENABLED_ORGS, or a platform administrator switched it on in the Platform Console (switchedOn).
  if (config.enabledOrgs !== "all" && !switchedOn && !config.enabledOrgs.includes(organizationId.toLowerCase())) return { enabled: false, reason: "Theo has not been switched on for your organisation yet." };
  return { enabled: true, config };
}

/** Cost in millionths of a pound, rounded up so a limit is never undercounted. Integer arithmetic only. */
export function costMicros(limits: TheoLimits, inputTokens: number, outputTokens: number) {
  const total = BigInt(Math.max(0, inputTokens)) * BigInt(limits.inputMicrosPerMillionTokens) + BigInt(Math.max(0, outputTokens)) * BigInt(limits.outputMicrosPerMillionTokens);
  return Number((total + BigInt(999_999)) / BigInt(1_000_000));
}
