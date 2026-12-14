/**
 * Platforms whose developer policies require explicit per-action human consent
 * before writing content or replies (no unattended automations, application-initiated
 * posts held for human approval, and in-person-only live mutations and comment actions).
 */
export const humanConsentPlatforms: ReadonlySet<string> = new Set(["youtube"]);

/** Whether `platform` requires explicit per-action human consent for write actions. */
export const requiresHumanConsent = (platform: string | undefined): boolean =>
  platform !== undefined && humanConsentPlatforms.has(platform);
