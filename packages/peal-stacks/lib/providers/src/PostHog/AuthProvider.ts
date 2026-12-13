import { DEFAULT_API_BASE_URL } from "@distilled.cloud/posthog/Credentials";
import { AuthError } from "alchemy/Auth/AuthProvider";
import { getEnv, getEnvRedacted } from "alchemy/Auth/Env";
import {
  makeStoredAuthProvider,
  storedSecret,
  storedValueText,
} from "alchemy/Auth/StoredAuthProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const POSTHOG_AUTH_PROVIDER_NAME = "PostHog";

/** A personal API key and the PostHog it is for, as a profile or CI holds them. */
export interface PostHogResolvedCredentials {
  readonly apiKey: Redacted.Redacted<string>;
  readonly apiBaseUrl: string;
  readonly source: { readonly type: string; readonly details?: string };
}

const readEnvironment = Effect.gen(function* () {
  const apiKey = yield* getEnvRedacted("POSTHOG_API_KEY");
  if (!apiKey) {
    return yield* AuthError.make({
      message: "PostHog CI credentials not found. Set POSTHOG_API_KEY.",
    });
  }

  return {
    apiKey,
    apiBaseUrl: (yield* getEnv("POSTHOG_HOST")) ?? DEFAULT_API_BASE_URL,
    source: { type: "env" },
  } satisfies PostHogResolvedCredentials;
});

const postHogAuth = makeStoredAuthProvider<PostHogResolvedCredentials>({
  provider: POSTHOG_AUTH_PROVIDER_NAME,
  fields: [
    {
      name: "apiKey",
      label:
        "PostHog personal API key (scopes: project:write, dashboard:write, insight:write, cohort:write, warehouse_view:write)",
      secret: true,
    },
    {
      name: "apiBaseUrl",
      label: "PostHog host (https://eu.posthog.com for EU Cloud)",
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
      name: "POSTHOG_API_KEY",
      required: true,
      secret: true,
      description: "A personal API key with project:write on the project.",
    },
    {
      name: "POSTHOG_HOST",
      required: false,
      description: "The PostHog the key is for, https://eu.posthog.com for EU Cloud.",
    },
  ],
});

/**
 * Registers PostHog in Alchemy's auth providers, so `alchemy profile edit
 * --add PostHog` stores a key and CI reads `POSTHOG_API_KEY`.
 */
export const PostHogAuth = postHogAuth.layer;
