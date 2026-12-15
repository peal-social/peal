/** V2 domain models (`access`, `accounts`, `publishing`, `reviews`, `ads`, `analytics`, `billing`) land in Phases 1–2. */
export const domainModels = [
  "access",
  "accounts",
  "publishing",
  "reviews",
  "ads",
  "analytics",
  "billing",
] as const;

export type DomainModelName = (typeof domainModels)[number];
