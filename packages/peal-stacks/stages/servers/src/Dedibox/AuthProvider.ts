import { getEnv, getEnvRedactedRequired } from "alchemy/Auth/Env";
import {
  makeStoredAuthProvider,
  storedSecret,
  storedValueText,
  type StoredAuthConfig,
} from "alchemy/Auth/StoredAuthProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const SCALEWAY_AUTH_PROVIDER_NAME = "Scaleway";
export const SCW_SECRET_KEY_ENV = "SCW_SECRET_KEY";
export const SCW_DEFAULT_ZONE_ENV = "SCW_DEFAULT_ZONE";
export const SCW_API_URL_ENV = "SCW_API_URL";

/** Peal's Dedibox: the zone its server is in, the SDK's default too. */
export const defaultZone = "fr-par-1";

export type ScalewayAuthConfig = StoredAuthConfig;

export interface ScalewayResolvedCredentials {
  readonly type: "secretKey";
  readonly secretKey: Redacted.Redacted<string>;
  readonly zone: string;
  readonly apiUrl: string | undefined;
  readonly source: {
    readonly type: ScalewayAuthConfig["method"] | "env";
    readonly details?: string;
  };
}

const scalewayAuth = makeStoredAuthProvider<ScalewayResolvedCredentials>({
  provider: SCALEWAY_AUTH_PROVIDER_NAME,
  fields: [
    { name: "secretKey", label: "Scaleway API key's secret key", secret: true },
    { name: "zone", label: "Scaleway zone", optional: true, placeholder: defaultZone },
    { name: "apiUrl", label: "Scaleway API endpoint", optional: true },
  ],
  toResolved: (values) => ({
    type: "secretKey",
    secretKey: storedSecret(values["secretKey"]) ?? Redacted.make(""),
    zone: storedValueText(values["zone"]) ?? defaultZone,
    apiUrl: storedValueText(values["apiUrl"]),
    source: { type: "stored" },
  }),
  readEnvironment: Effect.all(
    {
      secretKey: getEnvRedactedRequired(SCW_SECRET_KEY_ENV),
      zone: getEnv(SCW_DEFAULT_ZONE_ENV),
      apiUrl: getEnv(SCW_API_URL_ENV),
    },
    { concurrency: 1 },
  ).pipe(
    Effect.map(({ secretKey, zone, apiUrl }) => ({
      type: "secretKey" as const,
      secretKey,
      zone: zone ?? defaultZone,
      apiUrl,
      source: { type: "env" as const, details: SCW_SECRET_KEY_ENV },
    })),
  ),
  environment: [
    { name: SCW_SECRET_KEY_ENV, required: true, secret: true },
    { name: SCW_DEFAULT_ZONE_ENV, required: false },
    { name: SCW_API_URL_ENV, required: false },
  ],
});

/**
 * Scaleway's credential as an Alchemy auth provider, so the profile holds
 * it (`alchemy profile edit --profile peal --add Scaleway --method stored
 * --set secretKey=-`, the key on standard input), as Hetzner's token is.
 * `SCW_SECRET_KEY` in the environment wins over the profile, as for every
 * provider.
 */
export const ScalewayAuth = scalewayAuth.layer;
