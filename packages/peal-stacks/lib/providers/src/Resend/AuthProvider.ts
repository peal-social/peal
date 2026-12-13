import { DEFAULT_API_BASE_URL } from "@distilled.cloud/resend/Credentials";
import { AuthError } from "alchemy/Auth/AuthProvider";
import { getEnv, getEnvRedacted } from "alchemy/Auth/Env";
import {
  makeStoredAuthProvider,
  storedSecret,
  storedValueText,
} from "alchemy/Auth/StoredAuthProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const RESEND_AUTH_PROVIDER_NAME = "Resend";

/** A full-access Resend key, as a profile or CI holds it: the key that makes domains and keys. */
export interface ResendResolvedCredentials {
  readonly apiKey: Redacted.Redacted<string>;
  readonly apiBaseUrl: string;
  readonly source: { readonly type: string; readonly details?: string };
}

const readEnvironment = Effect.gen(function* () {
  const apiKey = yield* getEnvRedacted("RESEND_API_KEY");
  if (!apiKey) {
    return yield* AuthError.make({
      message: "Resend CI credentials not found. Set RESEND_API_KEY.",
    });
  }

  return {
    apiKey,
    apiBaseUrl: (yield* getEnv("RESEND_API_BASE_URL")) ?? DEFAULT_API_BASE_URL,
    source: { type: "env" },
  } satisfies ResendResolvedCredentials;
});

const resendAuth = makeStoredAuthProvider<ResendResolvedCredentials>({
  provider: RESEND_AUTH_PROVIDER_NAME,
  fields: [
    { name: "apiKey", label: "Resend API key with full access", secret: true },
    {
      name: "apiBaseUrl",
      label: "Resend API base URL",
      optional: true,
      placeholder: DEFAULT_API_BASE_URL,
    },
  ],
  toResolved: (values, source) => ({
    apiKey: storedSecret(values["apiKey"]) ?? Redacted.make(""),
    apiBaseUrl: storedValueText(values["apiBaseUrl"]) ?? DEFAULT_API_BASE_URL,
    source: { type: source },
  }),
  readEnvironment,
  environment: [
    {
      name: "RESEND_API_KEY",
      required: true,
      secret: true,
      description: "A Resend API key with full access.",
    },
    { name: "RESEND_API_BASE_URL", required: false, description: "Resend's API base URL." },
  ],
});

/**
 * Registers Resend in Alchemy's auth providers, so `alchemy profile edit
 * --add Resend` stores a key and CI reads `RESEND_API_KEY`. That deploying
 * key is full access; the key the server sends with is an `ApiKey`
 * resource, sending only.
 */
export const ResendAuth = resendAuth.layer;
