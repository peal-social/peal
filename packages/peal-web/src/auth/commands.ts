import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import {
  broadcastAuthEvent,
  clearPendingOAuthContext,
  clearSessionHint,
  fetchCurrentSessionEffect,
  handleDomainRefusalEffect,
  SessionUserSchema,
  signInEmailEffect,
  signOutEffect,
  signUpEmailEffect,
} from "#auth/session";
import { clearIssuedKeySecrets } from "#lib/key-secret-cache";
import { forgetCrispConversation } from "#lib/support";
import {
  forgetUserQueryCacheEffect,
  sweepExpiredCacheEffect,
  type IdbBackend,
} from "#sync/idb-kvs";

export const SessionCheckResultSchema = Schema.Union([
  Schema.TaggedStruct("Authenticated", { user: SessionUserSchema }),
  Schema.TaggedStruct("Unauthenticated", {}),
  Schema.TaggedStruct("Offline", {}),
]);

export const AuthMutationResultSchema = Schema.Union([
  Schema.TaggedStruct("Ok", { user: Schema.NullOr(SessionUserSchema) }),
  Schema.TaggedStruct("Error", { message: Schema.String }),
]);

/**
 * Verifies the live Better Auth session cookie (`GET /api/auth/get-session`),
 * optionally purging a previous user's cache beforehand on cross-tab account switches.
 */
export class VerifySessionCommand extends Command.Service<VerifySessionCommand>()(
  "peal/auth/VerifySession",
  {
    args: {
      purgeUserId: Schema.NullOr(Schema.String),
    },
    success: SessionCheckResultSchema,
  },
) {}

/**
 * Detached background boot sweep removing expired (> 7d) or corrupt IndexedDB
 * cache entries without delaying session verification.
 */
export class SweepExpiredCacheCommand extends Command.Service<SweepExpiredCacheCommand>()(
  "peal/auth/SweepExpiredCache",
  {
    args: {},
    success: Schema.Void,
  },
) {}

/**
 * Purges a user's IndexedDB cache (arming the monotonic write barrier
 * synchronously), optionally clears the session hint and broadcasts a
 * cross-tab account switch.
 */
export class PurgeAuthCacheCommand extends Command.Service<PurgeAuthCacheCommand>()(
  "peal/auth/PurgeAuthCache",
  {
    args: {
      userId: Schema.NullOr(Schema.String),
      clearHint: Schema.Boolean,
      clearPendingOAuth: Schema.Boolean,
      broadcastSwitchTo: Schema.NullOr(Schema.String),
    },
    success: Schema.Void,
  },
) {}

/**
 * Purges a single workspace's IndexedDB cache (arming the monotonic write
 * barrier synchronously) on `WorkspaceNotFound` refusals without disturbing
 * other workspaces for the same user.
 */
export class PurgeWorkspaceCacheCommand extends Command.Service<PurgeWorkspaceCacheCommand>()(
  "peal/auth/PurgeWorkspaceCache",
  {
    args: {
      userId: Schema.String,
      workspaceId: Schema.String,
    },
    success: Schema.Void,
  },
) {}

/**
 * Full privacy-safe sign-out: clears hint, awaits IDB purge + write barrier,
 * notifies sibling tabs, and invokes `POST /api/auth/sign-out`.
 */
export class SignOutCommand extends Command.Service<SignOutCommand>()("peal/auth/SignOut", {
  args: { userId: Schema.NullOr(Schema.String) },
  success: Schema.Void,
}) {}

/** Signs in with email + redacted password via `POST /api/auth/sign-in/email`. */
export class SignInCommand extends Command.Service<SignInCommand>()("peal/auth/SignInEmail", {
  args: { email: Schema.String, password: Schema.Redacted(Schema.String) },
  success: AuthMutationResultSchema,
}) {}

/** Creates an account with redacted password via `POST /api/auth/sign-up/email`. */
export class SignUpCommand extends Command.Service<SignUpCommand>()("peal/auth/SignUpEmail", {
  args: {
    name: Schema.String,
    email: Schema.String,
    password: Schema.Redacted(Schema.String),
  },
  success: AuthMutationResultSchema,
}) {}

export type AuthCommandsService =
  | VerifySessionCommand
  | SweepExpiredCacheCommand
  | PurgeAuthCacheCommand
  | PurgeWorkspaceCacheCommand
  | SignOutCommand
  | SignInCommand
  | SignUpCommand;

/**
 * Builds the Effect layer providing all auth `Command.Service`s.
 * Defaults to browser `fetch` and pooled IndexedDB; tests pass `fetchImpl`
 * and `makeMemoryIdbBackend()` for deterministic, zero-network runs.
 */
export const makeAuthCommandsLayer = (options?: {
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<AuthCommandsService> =>
  Layer.mergeAll(
    VerifySessionCommand.toLayer(({ purgeUserId }) =>
      Effect.gen(function* () {
        if (purgeUserId !== null) {
          clearPendingOAuthContext();
          forgetCrispConversation();
          yield* forgetUserQueryCacheEffect(purgeUserId, options?.backend);
        }
        return yield* fetchCurrentSessionEffect(options);
      }),
    ),
    SweepExpiredCacheCommand.toLayer(() =>
      sweepExpiredCacheEffect({ backend: options?.backend }).pipe(Effect.asVoid),
    ),
    PurgeAuthCacheCommand.toLayer(({ userId, clearHint, clearPendingOAuth, broadcastSwitchTo }) =>
      Effect.gen(function* () {
        if (clearPendingOAuth) {
          clearPendingOAuthContext();
        }
        if (clearHint) {
          clearSessionHint();
        }
        if (userId !== null) {
          clearIssuedKeySecrets();
          forgetCrispConversation();
          yield* forgetUserQueryCacheEffect(userId, options?.backend);
          if (broadcastSwitchTo !== null) {
            broadcastAuthEvent({
              _tag: "SwitchedUser",
              previousUserId: userId,
              nextUserId: broadcastSwitchTo,
            });
          }
        }
      }),
    ),
    PurgeWorkspaceCacheCommand.toLayer(({ userId, workspaceId }) =>
      handleDomainRefusalEffect({
        refusalTag: "WorkspaceNotFound",
        userId,
        workspaceId,
        backend: options?.backend,
      }),
    ),
    SignOutCommand.toLayer(({ userId }) =>
      Effect.sync(() => {
        clearIssuedKeySecrets();
        forgetCrispConversation();
      }).pipe(
        Effect.andThen(
          signOutEffect({
            userId,
            baseUrl: options?.baseUrl,
            fetchImpl: options?.fetchImpl,
            backend: options?.backend,
          }),
        ),
      ),
    ),
    SignInCommand.toLayer((args) => signInEmailEffect(args, options)),
    SignUpCommand.toLayer((args) => signUpEmailEffect(args, options)),
  );

/**
 * Zero-network offline auth commands layer for UI tests that mount `App`
 * without exercising live auth endpoints.
 */
export const OfflineAuthCommandsLayer: Layer.Layer<AuthCommandsService> = Layer.mergeAll(
  VerifySessionCommand.toLayer(() => Effect.succeed({ _tag: "Offline" } as const)),
  SweepExpiredCacheCommand.toLayer(() => Effect.void),
  PurgeAuthCacheCommand.toLayer(() => Effect.void),
  PurgeWorkspaceCacheCommand.toLayer(() => Effect.void),
  SignOutCommand.toLayer(() => Effect.void),
  SignInCommand.toLayer(() =>
    Effect.succeed({ _tag: "Error", message: "Offline in test" } as const),
  ),
  SignUpCommand.toLayer(() =>
    Effect.succeed({ _tag: "Error", message: "Offline in test" } as const),
  ),
);
