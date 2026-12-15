export { AppStack } from "./app.stack.ts";
export { GlobalStack } from "./global.stack.ts";
export { SiteStack } from "./site.stack.ts";
export { TelemetryStack } from "./telemetry.stack.ts";

/** Alchemy Infrastructure-as-Effect stack names for Peal V2. */
export const stackNames = ["app", "site", "telemetry", "global"] as const;

export type StackName = (typeof stackNames)[number];
