import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Component, Router, UiSchema } from "effect/ui";
import {
  PurgeAuthCacheCommand,
  SessionCheckResultSchema,
  SignOutCommand,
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
});

export type AuthState = typeof AuthModelSchema.Type;

export const AuthMessage = UiSchema.TaggedEnum({
  Verified: { outcome: SessionCheckResultSchema },
  SignedIn: { user: SessionUserSchema, workspaceSlug: Schema.String },
  RefreshRequested: {},
  SignOutRequested: {},
  SignedOutCompleted: {},
  ReceivedOtherTabEvent: { event: AuthBroadcastEventSchema },
});

const WriteSessionHintCommand = Command.make(
  "AuthWriteSessionHint",
  { args: { user: SessionUserSchema, workspaceSlug: Schema.String } },
  ({ user, workspaceSlug }) =>
    Effect.sync(() => {
      writeSessionHint({
        user,
        lastWorkspaceSlug: workspaceSlug,
        savedAt: DateTime.toEpochMillis(DateTime.nowUnsafe()),
      });
    }),
);

/**
 * Render-first hosted auth provider:
 * - Reads `peal:session-hint` synchronously on init so cached workspace views
 *   paint immediately from IndexedDB on frame 0.
 * - Verifies the live session cookie in the background (`GET /api/auth/get-session`)
 *   and sweeps expired (> 7d) IndexedDB entries concurrently.
 * - Coordinates cross-tab sign-out & account-switch IDB purges before navigation.
 */
export const AuthProvider = Component.define({
  name: "AuthProvider",
  model: AuthModelSchema,
  message: AuthMessage,
  shares: {
    value: ({ model }) => model,
    receives: ["SignedIn", "RefreshRequested", "SignOutRequested"],
  },
}).make({
  init: ($) => {
    const hint = readSessionHint();
    const initial: AuthState =
      hint !== null
        ? { status: "signed-in", user: hint.user, offline: false }
        : { status: "checking", user: null, offline: false };
    return $.set(initial).run(
      VerifySessionCommand.make({ purgeUserId: null, sweepExpired: true }).pipe(
        Command.map((outcome) => AuthMessage.Verified({ outcome })),
      ),
    );
  },
  update: {
    Verified: ($, { outcome }) => {
      if (outcome._tag === "Offline") {
        return $.evolve({ offline: true });
      }
      if (outcome._tag === "Unauthenticated") {
        const previousId = $.model.user?.id ?? null;
        return $.evolve({ status: "signed-out", user: null, offline: false }).run(
          PurgeAuthCacheCommand.make({
            userId: previousId,
            clearHint: true,
            broadcastSwitchTo: null,
          }).pipe(Command.asNoop),
        );
      }
      const previousId = $.model.user?.id ?? null;
      const switched = previousId !== null && previousId !== outcome.user.id;
      const hintSlug = readSessionHint()?.lastWorkspaceSlug ?? DEFAULT_WORKSPACE;
      const step = $.evolve({ status: "signed-in", user: outcome.user, offline: false }).run(
        WriteSessionHintCommand.make({ user: outcome.user, workspaceSlug: hintSlug }).pipe(
          Command.asNoop,
        ),
      );
      return switched
        ? step.run(
            PurgeAuthCacheCommand.make({
              userId: previousId,
              clearHint: false,
              broadcastSwitchTo: null,
            }).pipe(Command.asNoop),
          )
        : step;
    },
    SignedIn: ($, { user, workspaceSlug }) => {
      const previousId = $.model.user?.id ?? null;
      const switched = previousId !== null && previousId !== user.id;
      const step = $.evolve({ status: "signed-in", user, offline: false }).run(
        WriteSessionHintCommand.make({ user, workspaceSlug }).pipe(Command.asNoop),
      );
      return switched
        ? step.run(
            PurgeAuthCacheCommand.make({
              userId: previousId,
              clearHint: false,
              broadcastSwitchTo: user.id,
            }).pipe(Command.asNoop),
          )
        : step;
    },
    RefreshRequested: ($) =>
      $.run(
        VerifySessionCommand.make({ purgeUserId: null, sweepExpired: false }).pipe(
          Command.map((outcome) => AuthMessage.Verified({ outcome })),
        ),
      ),
    SignOutRequested: ($) =>
      $.evolve({ status: "signed-out", user: null, offline: false }).run(
        SignOutCommand.make({ userId: $.model.user?.id ?? null }).pipe(
          Command.map(() => AuthMessage.SignedOutCompleted()),
        ),
      ),
    SignedOutCompleted: ($) =>
      $.run(Router.push(AppRoute, AppRoute.Login({})).pipe(Command.asNoop)),
    ReceivedOtherTabEvent: ($, { event }: { readonly event: AuthBroadcastEvent }) => {
      if (event._tag === "SignedOut") {
        const wasSignedOut = $.model.status === "signed-out" && $.model.user === null;
        const purge = PurgeAuthCacheCommand.make({
          userId: event.userId,
          clearHint: true,
          broadcastSwitchTo: null,
        });
        return $.evolve({ status: "signed-out", user: null }).run(
          wasSignedOut
            ? purge.pipe(Command.asNoop)
            : purge.pipe(Command.map(() => AuthMessage.SignedOutCompleted())),
        );
      }
      return $.run(
        VerifySessionCommand.make({
          purgeUserId: event.previousUserId,
          sweepExpired: false,
        }).pipe(Command.map((outcome) => AuthMessage.Verified({ outcome }))),
      );
    },
  },
  subscriptions: () => [
    otherTabsAuthSubscription((event) => AuthMessage.ReceivedOtherTabEvent({ event })),
  ],
});
