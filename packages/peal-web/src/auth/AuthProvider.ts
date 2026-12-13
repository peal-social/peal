import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Component, Router, UiSchema } from "effect/ui";
import {
  PurgeAuthCacheCommand,
  SessionCheckResultSchema,
  SignOutCommand,
  SweepExpiredCacheCommand,
  VerifySessionCommand,
} from "#auth/commands";
import {
  AuthBroadcastEventSchema,
  otherTabsAuthSubscription,
  readSessionHint,
  SessionUserSchema,
  writeSessionHint,
  type AuthBroadcastEvent,
} from "#auth/session";
import { AppRoute, DEFAULT_WORKSPACE } from "#routes";

export const AuthStatusSchema = Schema.Literals(["checking", "signed-in", "signed-out"]);

const AuthModelSchema = Schema.Struct({
  status: AuthStatusSchema,
  user: Schema.NullOr(SessionUserSchema),
  offline: Schema.Boolean,
  /** True while `SignOutCommand` or cross-tab sign-out IDB purge is still in flight. */
  signingOut: Schema.Boolean,
  /** Monotonic generation counter discarding stale in-flight verification replies. */
  generation: Schema.Finite,
});

export interface AuthState {
  readonly status: typeof AuthStatusSchema.Type;
  readonly user: typeof SessionUserSchema.Type | null;
  readonly offline: boolean;
  readonly signingOut: boolean;
}

export const AuthMessage = UiSchema.TaggedEnum({
  Verified: { outcome: SessionCheckResultSchema, generation: Schema.Finite },
  SignedIn: {
    user: SessionUserSchema,
    workspaceSlug: Schema.String,
    navigateToWorkspace: Schema.Boolean,
  },
  NavigateToWorkspaceCompleted: { workspaceSlug: Schema.String, generation: Schema.Finite },
  RefreshRequested: {},
  SignOutRequested: {},
  RememberWorkspaceSlug: { workspaceSlug: Schema.String },
  SignedOutCompleted: { generation: Schema.Finite },
  ReceivedOtherTabEvent: { event: AuthBroadcastEventSchema },
});

const WriteSessionHintCommand = Command.make(
  "AuthWriteSessionHint",
  { args: { user: SessionUserSchema, workspaceSlug: Schema.NullOr(Schema.String) } },
  ({ user, workspaceSlug }) =>
    Effect.sync(() => {
      const existing = readSessionHint();
      const resolvedSlug =
        workspaceSlug ??
        (existing !== null && existing.user.id === user.id
          ? existing.lastWorkspaceSlug
          : DEFAULT_WORKSPACE);
      writeSessionHint({
        user,
        lastWorkspaceSlug: resolvedSlug,
        savedAt: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      });
    }),
);

/**
 * Render-first hosted auth provider:
 * - Marked `restore: false` so `SessionUser` PII / impersonation state and the
 *   monotonic `generation` counter are never snapshotted into `window.history.state`.
 * - Reads `peal:session-hint` synchronously on init (skipping impersonated hints)
 *   so cached workspace views paint immediately from IndexedDB on frame 0.
 * - Verifies the live session cookie in the background with a monotonic
 *   `generation` guard so stale replies or async navigation completions can
 *   never clobber a newer sign-in or resurrect a signed-out session.
 * - Runs expired-entry boot sweep detached from verification.
 * - Coordinates cross-tab sign-out & account-switch IDB purges before navigation
 *   using `Router.replace` so authenticated state is not retained in history.
 */
export const AuthProvider = Component.define({
  name: "AuthProvider",
  restore: false,
  model: AuthModelSchema,
  message: AuthMessage,
  shares: {
    value: ({ model }): AuthState => ({
      status: model.status,
      user: model.user,
      offline: model.offline,
      signingOut: model.signingOut,
    }),
    receives: ["SignedIn", "RefreshRequested", "SignOutRequested", "RememberWorkspaceSlug"],
  },
}).make({
  init: ($) => {
    const hint = readSessionHint();
    const initial =
      hint !== null
        ? {
            status: "signed-in" as const,
            user: hint.user,
            offline: false,
            signingOut: false,
            generation: 0,
          }
        : {
            status: "checking" as const,
            user: null,
            offline: false,
            signingOut: false,
            generation: 0,
          };
    return $.set(initial)
      .run(
        VerifySessionCommand.make({ purgeUserId: null }).pipe(
          Command.map((outcome) => AuthMessage.Verified({ outcome, generation: 0 })),
        ),
      )
      .run(SweepExpiredCacheCommand.make({}).pipe(Command.asNoop));
  },
  update: {
    Verified: ($, { outcome, generation }) => {
      if (generation !== $.model.generation) {
        return $.model;
      }
      if (outcome._tag === "Offline") {
        return $.evolve({ offline: true });
      }
      if (outcome._tag === "Unauthenticated") {
        const previousId = $.model.user?.id ?? null;
        const purge = PurgeAuthCacheCommand.make({
          userId: previousId,
          clearHint: true,
          clearPendingOAuth: true,
          broadcastSwitchTo: null,
        });
        return $.evolve({
          status: "signed-out",
          user: null,
          offline: false,
          signingOut: previousId !== null,
        }).run(
          previousId !== null
            ? purge.pipe(Command.map(() => AuthMessage.SignedOutCompleted({ generation })))
            : purge.pipe(Command.asNoop),
        );
      }
      const previousId = $.model.user?.id ?? null;
      const switched = previousId !== null && previousId !== outcome.user.id;
      const impersonated = outcome.user.impersonatedBy !== null;
      const base = $.evolve({
        status: "signed-in",
        user: outcome.user,
        offline: false,
        signingOut: false,
      });

      if (impersonated) {
        return base.run(
          PurgeAuthCacheCommand.make({
            userId: switched ? previousId : null,
            clearHint: true,
            clearPendingOAuth: switched,
            broadcastSwitchTo: switched ? outcome.user.id : null,
          }).pipe(Command.asNoop),
        );
      }

      const withHint = base.run(
        WriteSessionHintCommand.make({
          user: outcome.user,
          workspaceSlug: switched ? DEFAULT_WORKSPACE : null,
        }).pipe(Command.asNoop),
      );
      return switched
        ? withHint.run(
            PurgeAuthCacheCommand.make({
              userId: previousId,
              clearHint: false,
              clearPendingOAuth: true,
              broadcastSwitchTo: outcome.user.id,
            }).pipe(Command.asNoop),
          )
        : withHint;
    },

    SignedIn: ($, { user, workspaceSlug, navigateToWorkspace }) => {
      const previousId = $.model.user?.id ?? null;
      const switched = previousId !== null && previousId !== user.id;
      const impersonated = user.impersonatedBy !== null;
      const nextGeneration = $.model.generation + 1;

      const base = $.evolve({
        status: "signed-in",
        user,
        offline: false,
        signingOut: false,
        generation: nextGeneration,
      });

      const withHint = impersonated
        ? base
        : base.run(WriteSessionHintCommand.make({ user, workspaceSlug }).pipe(Command.asNoop));

      if (switched) {
        const purge = PurgeAuthCacheCommand.make({
          userId: previousId,
          clearHint: impersonated,
          clearPendingOAuth: true,
          broadcastSwitchTo: user.id,
        });
        return withHint.run(
          navigateToWorkspace
            ? purge.pipe(
                Command.map(() =>
                  AuthMessage.NavigateToWorkspaceCompleted({
                    workspaceSlug,
                    generation: nextGeneration,
                  }),
                ),
              )
            : purge.pipe(Command.asNoop),
        );
      }

      const withImpersonationClear = impersonated
        ? withHint.run(
            PurgeAuthCacheCommand.make({
              userId: null,
              clearHint: true,
              clearPendingOAuth: false,
              broadcastSwitchTo: null,
            }).pipe(Command.asNoop),
          )
        : withHint;

      return navigateToWorkspace
        ? withImpersonationClear.run(
            Router.replace(
              AppRoute,
              AppRoute.WorkspacePosts({ params: { workspace: workspaceSlug }, search: {} }),
            ).pipe(Command.asNoop),
          )
        : withImpersonationClear;
    },

    NavigateToWorkspaceCompleted: ($, { workspaceSlug, generation }) =>
      generation !== $.model.generation
        ? $.model
        : $.run(
            Router.replace(
              AppRoute,
              AppRoute.WorkspacePosts({ params: { workspace: workspaceSlug }, search: {} }),
            ).pipe(Command.asNoop),
          ),

    RefreshRequested: ($) => {
      const nextGeneration = $.model.generation + 1;
      return $.evolve({ generation: nextGeneration }).run(
        VerifySessionCommand.make({ purgeUserId: null }).pipe(
          Command.map((outcome) => AuthMessage.Verified({ outcome, generation: nextGeneration })),
        ),
      );
    },

    RememberWorkspaceSlug: ($, { workspaceSlug }) =>
      $.model.user === null || $.model.user.impersonatedBy !== null
        ? $.model
        : $.run(
            WriteSessionHintCommand.make({
              user: $.model.user,
              workspaceSlug,
            }).pipe(Command.asNoop),
          ),

    SignOutRequested: ($) => {
      if ($.model.signingOut) {
        return $.model;
      }
      const nextGeneration = $.model.generation + 1;
      return $.evolve({
        status: "signed-out",
        user: null,
        offline: false,
        signingOut: true,
        generation: nextGeneration,
      }).run(
        SignOutCommand.make({ userId: $.model.user?.id ?? null }).pipe(
          Command.map(() => AuthMessage.SignedOutCompleted({ generation: nextGeneration })),
        ),
      );
    },

    SignedOutCompleted: ($, { generation }) =>
      generation !== $.model.generation ? $.model : $.evolve({ signingOut: false }),

    ReceivedOtherTabEvent: ($, { event }: { readonly event: AuthBroadcastEvent }) => {
      if (event._tag === "SignedOut") {
        // If a sign-out/purge is already in flight in this tab, preserve its
        // generation and `signingOut` barrier; purge any distinct sibling userId silently.
        if ($.model.signingOut) {
          return event.userId === null
            ? $.model
            : $.run(
                PurgeAuthCacheCommand.make({
                  userId: event.userId,
                  clearHint: true,
                  clearPendingOAuth: true,
                  broadcastSwitchTo: null,
                }).pipe(Command.asNoop),
              );
        }
        const nextGeneration = $.model.generation + 1;
        const alreadySettledSignedOut =
          $.model.status === "signed-out" && $.model.user === null && !$.model.signingOut;
        const purge = PurgeAuthCacheCommand.make({
          userId: event.userId ?? $.model.user?.id ?? null,
          clearHint: true,
          clearPendingOAuth: true,
          broadcastSwitchTo: null,
        });
        return $.evolve({
          status: "signed-out",
          user: null,
          offline: false,
          signingOut: !alreadySettledSignedOut,
          generation: nextGeneration,
        }).run(
          alreadySettledSignedOut
            ? purge.pipe(Command.asNoop)
            : purge.pipe(
                Command.map(() => AuthMessage.SignedOutCompleted({ generation: nextGeneration })),
              ),
        );
      }
      const nextGeneration = $.model.generation + 1;
      // Immediately drop the previous user from state so sibling tabs never
      // keep rendering the old user if verification fails or goes offline.
      return $.evolve({
        status: "checking",
        user: null,
        offline: false,
        signingOut: false,
        generation: nextGeneration,
      }).run(
        VerifySessionCommand.make({
          purgeUserId: event.previousUserId,
        }).pipe(
          Command.map((outcome) => AuthMessage.Verified({ outcome, generation: nextGeneration })),
        ),
      );
    },
  },
  subscriptions: () => [
    otherTabsAuthSubscription((event) => AuthMessage.ReceivedOtherTabEvent({ event })),
  ],
});
