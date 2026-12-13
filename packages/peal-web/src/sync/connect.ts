import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "peal-domain-social-accounts/Platform";
import { t } from "#lib/i18n";
import { DenialTagSchema, type DenialTag } from "#sync/refusals";

export const ConnectablePlatformSchema = Schema.Struct({
  platform: Platform,
  signIn: Schema.Literals(["page", "secret"]),
  server: Schema.Boolean,
  logins: Schema.Array(Login),
  capabilities: Schema.Struct({
    posts: Schema.Boolean,
    threads: Schema.Boolean,
    maxMedia: Schema.Finite,
    unpublish: Schema.Boolean,
    edit: Schema.Boolean,
    reply: Schema.Boolean,
    postCounts: Schema.Boolean,
    accountCounts: Schema.Boolean,
    comments: Schema.Boolean,
  }),
});
export type ConnectablePlatform = typeof ConnectablePlatformSchema.Type;

export const ConnectedAccountSummarySchema = Schema.Struct({
  socialAccountId: SocialAccountId,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});
export type ConnectedAccountSummary = typeof ConnectedAccountSummarySchema.Type;

export const ConnectChoiceOptionSchema = Schema.Struct({
  platformAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});
export type ConnectChoiceOption = typeof ConnectChoiceOptionSchema.Type;

export const ListConnectableResultSchema = Schema.Union([
  Schema.TaggedStruct("Loaded", {
    platforms: Schema.Array(ConnectablePlatformSchema),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
  }),
]);

export const StartOAuthResultSchema = Schema.Union([
  Schema.TaggedStruct("Redirected", {
    url: Schema.String,
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export const ConnectEndResultSchema = Schema.Union([
  Schema.TaggedStruct("Connected", {
    socialAccountIds: Schema.Array(SocialAccountId),
    accounts: Schema.Array(ConnectedAccountSummarySchema),
  }),
  Schema.TaggedStruct("Choose", {
    selection: Schema.String,
    options: Schema.Array(ConnectChoiceOptionSchema),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);
export type ConnectEndResult = typeof ConnectEndResultSchema.Type;

const ConnectListPayloadSchema = Schema.Struct({
  platforms: Schema.Array(ConnectablePlatformSchema),
});

const StartPayloadSchema = Schema.Struct({
  url: Schema.String,
});

const EndedConnectedPayloadSchema = Schema.TaggedStruct("Connected", {
  socialAccountIds: Schema.Array(SocialAccountId),
  accounts: Schema.Array(ConnectedAccountSummarySchema),
});

const EndedChoosePayloadSchema = Schema.TaggedStruct("Choose", {
  selection: Schema.String,
  options: Schema.Array(ConnectChoiceOptionSchema),
});

const RefusalPayloadSchema = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.optionalKey(Schema.String),
});

const encodeJsonBody = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const isSafeRedirectUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const readJsonSafe = (response: Response): Effect.Effect<unknown> =>
  Effect.tryPromise({
    try: () => response.json(),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));

const postJson = (
  fetchFn: typeof fetch,
  url: string,
  payload: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): Effect.Effect<Response | null> =>
  Effect.gen(function* () {
    const body = yield* encodeJsonBody(payload);
    return yield* Effect.tryPromise({
      try: () =>
        fetchFn(url, {
          method: "POST",
          credentials: "include",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            ...extraHeaders,
          },
          body,
        }),
      catch: () => null,
    });
  }).pipe(Effect.orElseSucceed(() => null));

const formatConnectRefusal = (
  status: number,
  body: unknown,
): { readonly message: string; readonly denial: DenialTag | null } => {
  const decoded = Schema.decodeUnknownOption(RefusalPayloadSchema)(body);
  const tag = Option.isSome(decoded) ? decoded.value._tag : null;
  const reason = Option.isSome(decoded) ? decoded.value.reason : undefined;

  if (tag === "Unauthorized" || status === 401) {
    return { message: t("connect.error.unauthorized"), denial: "Unauthorized" };
  }
  if (tag === "WorkspaceNotFound") {
    return { message: t("connect.error.workspaceNotFound"), denial: "WorkspaceNotFound" };
  }
  if (tag === "SecondStepRequired") {
    return { message: t("connect.error.secondStep"), denial: "SecondStepRequired" };
  }
  if (tag === "MissingPermission" || status === 403) {
    return { message: t("channels.error.permission"), denial: null };
  }
  if (tag === "AlreadyConnected" || tag === "AccountIdTaken") {
    return { message: t("connect.error.alreadyConnected"), denial: null };
  }
  if (tag === "ReconnectMismatch") {
    return { message: t("connect.error.reconnectMismatch"), denial: null };
  }
  if (tag === "ConnectLimited" || status === 429) {
    return { message: t("connect.error.rateLimited"), denial: null };
  }
  if (tag === "InvalidConnectState") {
    return { message: t("connect.error.invalidState"), denial: null };
  }
  if (tag === "NotConnectable") {
    return { message: t("connect.error.notConnectable"), denial: null };
  }
  if (tag === "SignInRefused") {
    return {
      message:
        reason === "denied"
          ? t("connect.error.deniedOnPlatform")
          : t("connect.error.signInRefused"),
      denial: null,
    };
  }
  if (tag === "Unavailable" || status >= 500) {
    return { message: t("connect.error.unavailable"), denial: null };
  }
  return { message: t("connect.error.failed"), denial: null };
};

const parseConnectEnd = (response: Response, body: unknown): ConnectEndResult => {
  if (!response.ok) {
    const err = formatConnectRefusal(response.status, body);
    return { _tag: "Error", message: err.message, denial: err.denial };
  }
  const connected = Schema.decodeUnknownOption(EndedConnectedPayloadSchema)(body);
  if (Option.isSome(connected)) {
    return {
      _tag: "Connected",
      socialAccountIds: connected.value.socialAccountIds,
      accounts: connected.value.accounts,
    };
  }
  const choose = Schema.decodeUnknownOption(EndedChoosePayloadSchema)(body);
  if (Option.isSome(choose)) {
    return {
      _tag: "Choose",
      selection: choose.value.selection,
      options: choose.value.options,
    };
  }
  return { _tag: "Error", message: t("connect.error.failed"), denial: null };
};

export class ListConnectablePlatformsCommand extends Command.Service<ListConnectablePlatformsCommand>()(
  "peal/connect/ListPlatforms",
  {
    args: {},
    success: ListConnectableResultSchema,
  },
) {}

export class StartOAuthConnectCommand extends Command.Service<StartOAuthConnectCommand>()(
  "peal/connect/StartOAuth",
  {
    args: {
      workspaceId: WorkspaceId,
      platform: Platform,
      server: Schema.NullOr(Schema.String),
      socialAccountId: Schema.NullOr(SocialAccountId),
      login: Schema.NullOr(Login),
    },
    success: StartOAuthResultSchema,
  },
) {}

export class ConnectSecretAccountCommand extends Command.Service<ConnectSecretAccountCommand>()(
  "peal/connect/ConnectSecret",
  {
    args: {
      workspaceId: WorkspaceId,
      platform: Platform,
      identifier: Schema.NullOr(Schema.String),
      server: Schema.NullOr(Schema.String),
      secret: Schema.String,
      socialAccountId: Schema.NullOr(SocialAccountId),
      login: Schema.NullOr(Login),
    },
    success: ConnectEndResultSchema,
  },
) {}

export class CompleteOAuthCallbackCommand extends Command.Service<CompleteOAuthCallbackCommand>()(
  "peal/connect/CompleteCallback",
  {
    args: {
      platform: Platform,
      state: Schema.String,
      code: Schema.NullOr(Schema.String),
      error: Schema.NullOr(Schema.String),
      iss: Schema.NullOr(Schema.String),
    },
    success: ConnectEndResultSchema,
  },
) {}

export class ChooseConnectAccountsCommand extends Command.Service<ChooseConnectAccountsCommand>()(
  "peal/connect/ChooseAccounts",
  {
    args: {
      platform: Platform,
      selection: Schema.String,
      picked: Schema.Array(Schema.String),
    },
    success: ConnectEndResultSchema,
  },
) {}

export interface ConnectCommandsOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly navigateToUrl?: ((url: string) => void) | undefined;
}

const defaultNavigate = (url: string): void => {
  if (typeof window !== "undefined") {
    window.location.assign(url);
  }
};

/**
 * Live browser layer for Peal's social-account connection HTTP endpoints
 * (`/api/v1/social-accounts/connect/*`) with injectable `fetchImpl` and
 * `navigateToUrl` for deterministic testing.
 */
export const makeConnectCommandsLayer = (options?: ConnectCommandsOptions) => {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const navigateFn = options?.navigateToUrl ?? defaultNavigate;

  return Layer.mergeAll(
    ListConnectablePlatformsCommand.toLayer(() =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn("/api/v1/social-accounts/connect", {
              method: "GET",
              credentials: "include",
              headers: { accept: "application/json" },
            }),
          catch: () => null,
        });
        if (response === null || !response.ok) {
          return { _tag: "Error" as const, message: t("connect.error.loadPlatforms") };
        }
        const body = yield* readJsonSafe(response);
        const decoded = Schema.decodeUnknownOption(ConnectListPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return { _tag: "Error" as const, message: t("connect.error.loadPlatforms") };
        }
        return { _tag: "Loaded" as const, platforms: decoded.value.platforms };
      }).pipe(
        Effect.orElseSucceed(() => ({
          _tag: "Error" as const,
          message: t("connect.error.loadPlatforms"),
        })),
      ),
    ),
    StartOAuthConnectCommand.toLayer(({ workspaceId, platform, server, socialAccountId, login }) =>
      Effect.gen(function* () {
        const response = yield* postJson(
          fetchFn,
          `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}`,
          {
            workspaceId,
            ...(server !== null && server.trim() !== "" ? { server: server.trim() } : {}),
            ...(socialAccountId !== null ? { socialAccountId } : {}),
            ...(login !== null ? { login } : {}),
          },
          { [workspaceHeader]: workspaceId },
        );
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);
        if (!response.ok) {
          const err = formatConnectRefusal(response.status, body);
          return { _tag: "Error" as const, message: err.message, denial: err.denial };
        }
        const decoded = Schema.decodeUnknownOption(StartPayloadSchema)(body);
        if (Option.isNone(decoded) || !isSafeRedirectUrl(decoded.value.url)) {
          return { _tag: "Error" as const, message: t("connect.error.failed"), denial: null };
        }
        yield* Effect.sync(() => navigateFn(decoded.value.url));
        return { _tag: "Redirected" as const, url: decoded.value.url };
      }),
    ),
    ConnectSecretAccountCommand.toLayer(
      ({ workspaceId, platform, identifier, server, secret, socialAccountId, login }) =>
        Effect.gen(function* () {
          const response = yield* postJson(
            fetchFn,
            `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/secret`,
            {
              workspaceId,
              secret,
              ...(identifier !== null && identifier.trim() !== ""
                ? { identifier: identifier.trim() }
                : {}),
              ...(server !== null && server.trim() !== "" ? { server: server.trim() } : {}),
              ...(socialAccountId !== null ? { socialAccountId } : {}),
              ...(login !== null ? { login } : {}),
            },
            { [workspaceHeader]: workspaceId },
          );
          if (response === null) {
            return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
          }
          const body = yield* readJsonSafe(response);
          return parseConnectEnd(response, body);
        }),
    ),
    CompleteOAuthCallbackCommand.toLayer(({ platform, state, code, error, iss }) =>
      Effect.gen(function* () {
        const response = yield* postJson(
          fetchFn,
          `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/callback`,
          {
            state,
            ...(code !== null && code !== "" ? { code } : {}),
            ...(error !== null && error !== "" ? { error } : {}),
            ...(iss !== null && iss !== "" ? { iss } : {}),
          },
        );
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);
        return parseConnectEnd(response, body);
      }),
    ),
    ChooseConnectAccountsCommand.toLayer(({ platform, selection, picked }) =>
      Effect.gen(function* () {
        const response = yield* postJson(
          fetchFn,
          `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/accounts`,
          { selection, picked },
        );
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);
        return parseConnectEnd(response, body);
      }),
    ),
  );
};

export const OfflineConnectCommandsLayer = Layer.mergeAll(
  ListConnectablePlatformsCommand.toLayer(() =>
    Effect.succeed({ _tag: "Loaded" as const, platforms: [] }),
  ),
  StartOAuthConnectCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("connect.error.unavailable"),
      denial: null,
    }),
  ),
  ConnectSecretAccountCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("connect.error.unavailable"),
      denial: null,
    }),
  ),
  CompleteOAuthCallbackCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("connect.error.unavailable"),
      denial: null,
    }),
  ),
  ChooseConnectAccountsCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("connect.error.unavailable"),
      denial: null,
    }),
  ),
);
