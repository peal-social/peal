import { AuthError } from "alchemy/Auth/AuthProvider";
import { getEnv, getEnvRedacted } from "alchemy/Auth/Env";
import {
  makeStoredAuthProvider,
  storedSecret,
  storedValueText,
} from "alchemy/Auth/StoredAuthProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const GOOGLE_WORKSPACE_AUTH_PROVIDER_NAME = "GoogleWorkspace";

/**
 * Credentials for Google Workspace Admin SDK and Gmail APIs: a GCP service
 * account key JSON with Domain-Wide Delegation enabled, plus the Workspace
 * user email to impersonate (`subject`).
 */
export interface GoogleWorkspaceResolvedCredentials {
  readonly serviceAccountJson: Redacted.Redacted<string>;
  readonly subject: string;
  readonly apiBaseUrl: string | undefined;
  readonly source: { readonly type: string; readonly details?: string };
}

const readEnvironment = Effect.gen(function* () {
  const serviceAccountJson = yield* getEnvRedacted("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON");
  const subject = yield* getEnv("GOOGLE_WORKSPACE_SUBJECT");
  if (!serviceAccountJson || !subject) {
    return yield* AuthError.make({
      message:
        "Google Workspace credentials not found. Set GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON and GOOGLE_WORKSPACE_SUBJECT.",
    });
  }
  return {
    serviceAccountJson,
    subject,
    apiBaseUrl: yield* getEnv("GOOGLE_API_ENDPOINT"),
    source: { type: "env" },
  } satisfies GoogleWorkspaceResolvedCredentials;
});

const googleWorkspaceAuth = makeStoredAuthProvider<GoogleWorkspaceResolvedCredentials>({
  provider: GOOGLE_WORKSPACE_AUTH_PROVIDER_NAME,
  fields: [
    {
      name: "serviceAccountJson",
      label: "GCP service account key JSON (with Domain-Wide Delegation)",
      secret: true,
    },
    {
      name: "subject",
      label: "Google Workspace admin user email to impersonate (e.g. maxime@peal.social)",
    },
    {
      name: "apiBaseUrl",
      label: "Google API endpoint override",
      optional: true,
    },
  ],
  toResolved: (values, source) => ({
    serviceAccountJson: storedSecret(values["serviceAccountJson"]) ?? Redacted.make(""),
    subject: storedValueText(values["subject"]) ?? "",
    apiBaseUrl: storedValueText(values["apiBaseUrl"]),
    source: { type: source },
  }),
  readEnvironment,
  environment: [
    {
      name: "GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON",
      required: true,
      secret: true,
      description: "GCP service account key JSON with Domain-Wide Delegation enabled.",
    },
    {
      name: "GOOGLE_WORKSPACE_SUBJECT",
      required: true,
      description: "Google Workspace admin user email to impersonate via Domain-Wide Delegation.",
    },
    {
      name: "GOOGLE_API_ENDPOINT",
      required: false,
      description: "Optional Google API endpoint override.",
    },
  ],
});

/**
 * Registers GoogleWorkspace in Alchemy's auth providers, so `alchemy profile
 * edit --add GoogleWorkspace` stores the service account key and subject, or
 * CI or the stack's secrets supply `GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON`
 * and `GOOGLE_WORKSPACE_SUBJECT`.
 */
export const GoogleWorkspaceAuth = googleWorkspaceAuth.layer;
