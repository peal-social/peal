import { Credentials } from "@distilled.cloud/posthog/Credentials";
import { lazyCredentials } from "alchemy/Auth/Resolve";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { POSTHOG_AUTH_PROVIDER_NAME, type PostHogResolvedCredentials } from "./AuthProvider.ts";

/** The SDK's credentials, from the Alchemy profile that deploys (or CI's environment). */
export const fromAuthProvider = () =>
  Layer.effect(
    Credentials,
    lazyCredentials<PostHogResolvedCredentials>()(POSTHOG_AUTH_PROVIDER_NAME, (creds) => ({
      apiKey: creds.apiKey,
      apiBaseUrl: creds.apiBaseUrl,
    })).pipe(Effect.map(Effect.orDie)),
  );

/** Credentials provided from outside win (tests, another key); else the profile's. */
export const providedOrDefault = () =>
  Credentials.pipe(
    Effect.serviceOption,
    Effect.map((provided) =>
      Option.isSome(provided) ? Layer.succeed(Credentials, provided.value) : fromAuthProvider(),
    ),
    Layer.unwrap,
  );
