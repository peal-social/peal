import { Credentials, fromServiceAccountKey } from "@distilled.cloud/gcp/Credentials";
import { GCPCredentialsError } from "@distilled.cloud/gcp/Errors";
import { lazyCredentials } from "alchemy/Auth/Resolve";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  GOOGLE_WORKSPACE_AUTH_PROVIDER_NAME,
  type GoogleWorkspaceResolvedCredentials,
} from "./AuthProvider.ts";

/**
 * OAuth2 scopes delegated to the service account in Google Workspace Admin
 * (Security → Access and data control → API controls → Domain-wide delegation).
 */
export const GOOGLE_WORKSPACE_SCOPES: ReadonlyArray<string> = [
  "https://www.googleapis.com/auth/admin.directory.user.alias",
  "https://www.googleapis.com/auth/gmail.settings.basic",
  "https://www.googleapis.com/auth/gmail.settings.sharing",
  "https://www.googleapis.com/auth/gmail.labels",
];

const ServiceAccountKeyJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    client_email: Schema.NonEmptyString,
    private_key: Schema.NonEmptyString,
    private_key_id: Schema.optional(Schema.String),
    token_uri: Schema.optional(Schema.String),
    project_id: Schema.optional(Schema.String),
  }),
);

const decodeServiceAccountKey = Schema.decodeUnknownEffect(ServiceAccountKeyJsonSchema);

const invalidServiceAccountLayer = Layer.succeed(
  Credentials,
  Effect.fail(
    new GCPCredentialsError({
      message:
        "GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON must be a valid GCP service account key JSON with client_email and private_key.",
    }),
  ),
);

/**
 * Builds a `@distilled.cloud/gcp` `Credentials` layer from a service account
 * JSON string and Workspace subject email using Domain-Wide Delegation.
 */
export const fromServiceAccountJson = (
  serviceAccountJson: Redacted.Redacted<string>,
  subject: string,
  scopes: ReadonlyArray<string> = GOOGLE_WORKSPACE_SCOPES,
): Layer.Layer<Credentials> =>
  serviceAccountJson.pipe(
    Redacted.value,
    decodeServiceAccountKey,
    Effect.map((parsed) =>
      fromServiceAccountKey({
        clientEmail: parsed.client_email,
        privateKey: Redacted.make(parsed.private_key),
        ...(parsed.private_key_id === undefined ? {} : { privateKeyId: parsed.private_key_id }),
        ...(parsed.token_uri === undefined ? {} : { tokenUrl: parsed.token_uri }),
        ...(parsed.project_id === undefined ? {} : { project: parsed.project_id }),
        subject,
        scopes,
      }),
    ),
    Effect.orElseSucceed(() => invalidServiceAccountLayer),
    Layer.unwrap,
  );

/**
 * The SDK's credentials, from the Alchemy profile that deploys (or the
 * stack's secrets and environment variables).
 */
export const fromAuthProvider = () =>
  Layer.effect(
    Credentials,
    lazyCredentials<GoogleWorkspaceResolvedCredentials>()(
      GOOGLE_WORKSPACE_AUTH_PROVIDER_NAME,
      (creds) => creds,
    ).pipe(
      Effect.map((resolve) =>
        resolve.pipe(
          Effect.mapError(
            (error) =>
              new GCPCredentialsError({
                message: error instanceof Error ? error.message : String(error),
              }),
          ),
          Effect.flatMap((creds) =>
            Effect.gen(function* () {
              const service = yield* Credentials;
              return yield* service;
            }).pipe(
              Effect.provide(fromServiceAccountJson(creds.serviceAccountJson, creds.subject)),
            ),
          ),
        ),
      ),
    ),
  );

/** Credentials provided from outside win (tests, OAuth user); else the profile's. */
export const providedOrDefault = () =>
  Credentials.pipe(
    Effect.serviceOption,
    Effect.map((provided) =>
      Option.isSome(provided) ? Layer.succeed(Credentials, provided.value) : fromAuthProvider(),
    ),
    Layer.unwrap,
  );
