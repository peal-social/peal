/** End-to-end verification suite identifiers (wired in Phases 6–9). */
export const e2eSuiteNames = [
  "onboarding",
  "publishing",
  "reviews",
  "ads",
  "billing",
] as const;

export type E2eSuiteName = (typeof e2eSuiteNames)[number];
