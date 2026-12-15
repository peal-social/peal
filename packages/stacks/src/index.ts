/** Alchemy Infrastructure-as-Effect stack names (implemented in Phase 9). */
export const stackNames = ["app", "site", "telemetry", "global"] as const;

export type StackName = (typeof stackNames)[number];
