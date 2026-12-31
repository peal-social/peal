export { AppStack } from "./app.stack.ts";
export {
  CLOUD_BACKUP_POSTGRES_IMAGE,
  CLOUD_POSTGRES_MAX_CONNECTIONS,
  CLOUD_STACK_NAME,
  CloudStack,
  cloudStackProgram,
  resolveCloudInstanceType,
  resolveDirectPlanetScaleUrl,
} from "./cloud.stack.ts";
export {
  buildPostgresUrl,
  normalizeDockerSshEndpoint,
  optionalConfigRedacted,
  optionalConfigString,
  PEAL_EU_RESIDENCY,
  pealCloudState,
  resolveDockerSshEndpoint,
  resolveDockerSshEndpointFor,
  resolveServerImage,
  resolveStageProviderSecret,
  resolveStageSecret,
  resolveTelegramAlertPair,
} from "./eu-config.ts";
export { GlobalStack } from "./global.stack.ts";
export { SiteStack } from "./site.stack.ts";
export { TelemetryStack } from "./telemetry.stack.ts";
export { UptimeStack } from "./uptime.stack.ts";

export const stackNames = ["app", "cloud", "site", "telemetry", "global", "uptime"] as const;
export type StackName = (typeof stackNames)[number];
