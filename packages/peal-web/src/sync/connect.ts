import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "peal-domain-social-accounts/Platform";
import { t } from "#lib/i18n";
import { DenialTagSchema, type DenialTag } from "#sync/refusals";

export const PENDING_OAUTH_STORAGE_KEY = "peal:connect:pending";
export const PENDING_OAUTH_TTL_MS = 15 * 60 * 1000;

export const PendingOAuthContextSchema = Schema.Struct({
  workspaceId: WorkspaceId,
  workspaceSlug: Schema.String,
  platform: Platform,
  savedAt: Schema.Finite,
});
export type PendingOAuthContext = typeof PendingOAuthContextSchema.Type;

const PendingOAuthJsonCodec = Schema.fromJsonString(PendingOAuthContextSchema);

export interface PendingOAuthStorage {
  readonly read: () => PendingOAuthContext | null;
  readonly write: (context: PendingOAuthContext) => void;
  readonly clear: () => void;
}

export const makeBrowserPendingOAuthStorage = (): PendingOAuthStorage => ({
  read: () => {
    if (typeof window === "undefined") {
      return null;
    }
    try {
      const raw = window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY);
      if (raw === null) {
        return null;
      }
      const decoded = Schema.decodeOption(PendingOAuthJsonCodec)(raw);
      return Option.isSome(decoded) ? decoded.value : null;
    } catch {
      return null;
    }
  },
  write: (context) => {
    if (typeof window === "undefined") {
      return;
    }
    try {
      const encoded = Schema.encodeOption(PendingOAuthJsonCodec)(context);
      if (Option.isSome(encoded)) {
        window.sessionStorage.setItem(PENDING_OAUTH_STORAGE_KEY, encoded.value);
      }
    } catch {
      // Ignore storage failures in private browsing or locked-down sandboxes.
    }
  },
  clear: () => {
    if (typeof window === "undefined") {
      return;
    }
    try {
      window.sessionStorage.removeItem(PENDING_OAUTH_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors.
    }
  },
});

export const makeMemoryPendingOAuthStorage = (
  initial: PendingOAuthContext | null = null,
): PendingOAuthStorage & { readonly current: () => PendingOAuthContext | null } => {
  let value: PendingOAuthContext | null = initial;
  return {
    current: () => value,
    read: () => value,
    write: (context) => {
      value = context;
    },
    clear: () => {
      value = null;
    },
  };
};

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
    selection: Schema.Redacted(Schema.String),
    options: Schema.Array(ConnectChoiceOptionSchema),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);
export type ConnectEndResult = typeof ConnectEndResultSchema.Type;

export const CompleteOAuthCallbackResultSchema = Schema.Union([
  Schema.TaggedStruct("Connected", {
    socialAccountIds: Schema.Array(SocialAccountId),
    accounts: Schema.Array(ConnectedAccountSummarySchema),
    workspaceSlug: Schema.String,
  }),
  Schema.TaggedStruct("Choose", {
    selection: Schema.Redacted(Schema.String),
    options: Schema.Array(ConnectChoiceOptionSchema),
    workspaceId: WorkspaceId,
    workspaceSlug: Schema.String,
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
    workspaceSlug: Schema.NullOr(Schema.String),
  }),
]);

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
type RefusalPayload = typeof RefusalPayloadSchema.Type;
const decodeRefusalPayload = Schema.decodeUnknownOption(RefusalPayloadSchema);

const StartOAuthPayloadSchema = Schema.Struct({
  workspaceId: WorkspaceId,
  server: Schema.optionalKey(Schema.String),
  socialAccountId: Schema.optionalKey(SocialAccountId),
  login: Schema.optionalKey(Login),
});

const ConnectSecretPayloadSchema = Schema.Struct({
  workspaceId: WorkspaceId,
  secret: Schema.String,
  identifier: Schema.optionalKey(Schema.String),
  server: Schema.optionalKey(Schema.String),
  socialAccountId: Schema.optionalKey(SocialAccountId),
  login: Schema.optionalKey(Login),
});

const CompleteCallbackPayloadSchema = Schema.Struct({
  state: Schema.String,
  code: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  iss: Schema.optionalKey(Schema.String),
});

const ChooseAccountsPayloadSchema = Schema.Struct({
  selection: Schema.String,
  picked: Schema.Array(Schema.String),
});

const encodeStartOAuthPayload = Schema.encodeEffect(Schema.fromJsonString(StartOAuthPayloadSchema));
const encodeConnectSecretPayload = Schema.encodeEffect(
  Schema.fromJsonString(ConnectSecretPayloadSchema),
);
const encodeCompleteCallbackPayload = Schema.encodeEffect(
  Schema.fromJsonString(CompleteCallbackPayloadSchema),
);
const encodeChooseAccountsPayload = Schema.encodeEffect(
  Schema.fromJsonString(ChooseAccountsPayloadSchema),
);

interface ConnectRefusal {
  readonly message: string;
  readonly denial: DenialTag | null;
}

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
  encodedBody: Effect.Effect<string, Schema.SchemaError>,
  extraHeaders?: Readonly<Record<string, string>>,
): Effect.Effect<Response | null> =>
  Effect.gen(function* () {
    const body = yield* encodedBody;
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

const formatConnectRefusal = (status: number, refusal: RefusalPayload | null): ConnectRefusal => {
  const tag = refusal?._tag ?? null;
  const reason = refusal?.reason;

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
  if (tag === "AccountNotFound") {
    return { message: t("channels.inspector.disconnected"), denial: null };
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

const readConnectEnd = (response: Response): Effect.Effect<ConnectEndResult> =>
  Effect.gen(function* () {
    const body = yield* readJsonSafe(response);

    if (!response.ok) {
      const err = formatConnectRefusal(
        response.status,
        Option.getOrNull(decodeRefusalPayload(body)),
      );
      return { _tag: "Error" as const, message: err.message, denial: err.denial };
    }
    const connected = Schema.decodeUnknownOption(EndedConnectedPayloadSchema)(body);
    if (Option.isSome(connected)) {
      return {
        _tag: "Connected" as const,
        socialAccountIds: connected.value.socialAccountIds,
        accounts: connected.value.accounts,
      };
    }
    const choose = Schema.decodeUnknownOption(EndedChoosePayloadSchema)(body);
    if (Option.isSome(choose)) {
      return {
        _tag: "Choose" as const,
        selection: Redacted.make(choose.value.selection),
        options: choose.value.options,
      };
    }
    return { _tag: "Error" as const, message: t("connect.error.failed"), denial: null };
  });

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
      workspaceSlug: Schema.String,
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
      secret: Schema.Redacted(Schema.String),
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
      state: Schema.Redacted(Schema.String),
      code: Schema.NullOr(Schema.Redacted(Schema.String)),
      error: Schema.NullOr(Schema.String),
      iss: Schema.NullOr(Schema.String),
    },
    success: CompleteOAuthCallbackResultSchema,
  },
) {}

export class ChooseConnectAccountsCommand extends Command.Service<ChooseConnectAccountsCommand>()(
  "peal/connect/ChooseAccounts",
  {
    args: {
      workspaceId: WorkspaceId,
      platform: Platform,
      selection: Schema.Redacted(Schema.String),
      picked: Schema.Array(Schema.String),
    },
    success: ConnectEndResultSchema,
  },
) {}

export interface ConnectCommandsOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly navigateToUrl?: ((url: string) => void) | undefined;
  readonly pendingStorage?: PendingOAuthStorage | undefined;
}

const defaultNavigate = (url: string): void => {
  if (typeof window !== "undefined") {
    window.location.assign(url);
  }
};

/**
 * Live browser layer for Peal's social-account connection HTTP endpoints
 * (`/api/v1/social-accounts/connect/*`) with injectable `fetchImpl`,
 * `navigateToUrl`, and `pendingStorage` for deterministic testing.
 */
export const makeConnectCommandsLayer = (options?: ConnectCommandsOptions) => {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const navigateFn = options?.navigateToUrl ?? defaultNavigate;
  const storage = options?.pendingStorage ?? makeBrowserPendingOAuthStorage();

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
    StartOAuthConnectCommand.toLayer(
      ({ workspaceId, workspaceSlug, platform, server, socialAccountId, login }) =>
        Effect.gen(function* () {
          const response = yield* postJson(
            fetchFn,
            `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}`,
            encodeStartOAuthPayload({
              workspaceId,
              ...(server !== null && server.trim() !== "" ? { server: server.trim() } : {}),
              ...(socialAccountId !== null ? { socialAccountId } : {}),
              ...(login !== null ? { login } : {}),
            }),
            { [workspaceHeader]: workspaceId },
          );
          if (response === null) {
            return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
          }
          const body = yield* readJsonSafe(response);
          if (!response.ok) {
            const err = formatConnectRefusal(
              response.status,
              Option.getOrNull(decodeRefusalPayload(body)),
            );
            return { _tag: "Error" as const, message: err.message, denial: err.denial };
          }
          const decoded = Schema.decodeUnknownOption(StartPayloadSchema)(body);
          if (Option.isNone(decoded) || !isSafeRedirectUrl(decoded.value.url)) {
            return { _tag: "Error" as const, message: t("connect.error.failed"), denial: null };
          }
          const now = yield* Clock.currentTimeMillis;
          yield* Effect.sync(() => {
            storage.write({ workspaceId, workspaceSlug, platform, savedAt: now });
            navigateFn(decoded.value.url);
          });

          return { _tag: "Redirected" as const, url: decoded.value.url };
        }),
    ),
    ConnectSecretAccountCommand.toLayer(
      ({ workspaceId, platform, identifier, server, secret, socialAccountId, login }) =>
        Effect.gen(function* () {
          const response = yield* postJson(
            fetchFn,
            `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/secret`,
            encodeConnectSecretPayload({
              workspaceId,
              secret: Redacted.value(secret),
              ...(identifier !== null && identifier.trim() !== ""
                ? { identifier: identifier.trim() }
                : {}),
              ...(server !== null && server.trim() !== "" ? { server: server.trim() } : {}),
              ...(socialAccountId !== null ? { socialAccountId } : {}),
              ...(login !== null ? { login } : {}),
            }),
            { [workspaceHeader]: workspaceId },
          );
          if (response === null) {
            return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
          }

          return yield* readConnectEnd(response);
        }),
    ),
    CompleteOAuthCallbackCommand.toLayer(({ platform, state, code, error, iss }) =>
      Effect.gen(function* () {
        const pending = yield* Effect.sync(() => storage.read());
        const now = yield* Clock.currentTimeMillis;
        const fresh =
          pending !== null &&
          pending.platform === platform &&
          now >= pending.savedAt &&
          now - pending.savedAt <= PENDING_OAUTH_TTL_MS;
        if (!fresh || pending === null) {
          yield* Effect.sync(() => storage.clear());
          return {
            _tag: "Error" as const,
            message: t("connect.error.invalidState"),
            denial: null,
            workspaceSlug: pending?.workspaceSlug ?? null,
          };
        }
        const rawCode = code === null ? null : Redacted.value(code);
        const response = yield* postJson(
          fetchFn,
          `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/callback`,
          encodeCompleteCallbackPayload({
            state: Redacted.value(state),
            ...(rawCode !== null && rawCode !== "" ? { code: rawCode } : {}),
            ...(error !== null && error !== "" ? { error } : {}),
            ...(iss !== null && iss !== "" ? { iss } : {}),
          }),
          { [workspaceHeader]: pending.workspaceId },
        );
        if (response === null) {
          return {
            _tag: "Error" as const,
            message: t("auth.networkError"),
            denial: null,
            workspaceSlug: pending.workspaceSlug,
          };
        }
        const ended = yield* readConnectEnd(response);
        if (ended._tag === "Choose") {
          return {
            _tag: "Choose" as const,
            selection: ended.selection,
            options: ended.options,
            workspaceId: pending.workspaceId,
            workspaceSlug: pending.workspaceSlug,
          };
        }
        yield* Effect.sync(() => storage.clear());

        if (ended._tag === "Connected") {
          return {
            _tag: "Connected" as const,
            socialAccountIds: ended.socialAccountIds,
            accounts: ended.accounts,
            workspaceSlug: pending.workspaceSlug,
          };
        }
        return {
          _tag: "Error" as const,
          message: ended.message,
          denial: ended.denial,
          workspaceSlug: pending.workspaceSlug,
        };
      }),
    ),
    ChooseConnectAccountsCommand.toLayer(({ workspaceId, platform, selection, picked }) =>
      Effect.gen(function* () {
        const response = yield* postJson(
          fetchFn,
          `/api/v1/social-accounts/connect/${encodeURIComponent(platform)}/accounts`,
          encodeChooseAccountsPayload({ selection: Redacted.value(selection), picked }),
          { [workspaceHeader]: workspaceId },
        );
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const ended = yield* readConnectEnd(response);
        if (ended._tag === "Connected" || ended._tag === "Error") {
          yield* Effect.sync(() => storage.clear());
        }

        return ended;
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
      workspaceSlug: null,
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
