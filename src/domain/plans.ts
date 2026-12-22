/** Subscription plans. A plan decides which modules an organisation has; it never changes how Vardren looks. */
export const plans = ["standard", "professional", "enterprise"] as const;
export type Plan = (typeof plans)[number];
