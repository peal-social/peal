import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { connectSocialAccounts } from "../Permissions.ts";
import { Login, Platform } from "../Platform.ts";
import { AttemptId } from "./Attempt.id.ts";
import { AttemptCompleted, CompleteAttempt } from "./CompleteAttempt.command.ts";
import { AttemptExpired, ExpireAttempt } from "./ExpireAttempt.command.ts";
import { InvalidConnectState } from "./InvalidConnectState.rejection.ts";
import { AttemptStarted, attemptLifetime, StartAttempt } from "./StartAttempt.command.ts";

const fields = {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  instance: Schema.NullOr(Schema.String),
  accountId: Schema.NullOr(SocialAccountId),
  startedBy: UserId,
  expiresAt: Schema.DateTimeUtc,
};

export const AttemptState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Started", fields),
  // Completed or expired: kept only until `AttemptLifetime` removes it.
  Schema.TaggedStruct("Ended", fields),
]);
export type AttemptState = typeof AttemptState.Type;

/**
 * A member's sign-in on a platform, between leaving Peal and coming back,
 * keyed by the digest of its state. Bound to its member, its workspace and
 * its platform, it lasts 15 minutes and is completed once; then it is
 * removed (`AttemptLifetime`).
 */
export class Attempt extends Domain.Aggregate(
  "Attempt",
  {
    id: AttemptId,
    state: AttemptState,
    initial: { _tag: "Absent" },
    commands: [StartAttempt, CompleteAttempt, ExpireAttempt],
    keyOf: (command) => command.attemptId,
    decide: {
      StartAttempt: Effect.fn(function* (s, cmd, { now }) {
        const actor = yield* memberWith(connectSocialAccounts, cmd.workspaceId);
        if (s._tag !== "Absent") return yield* InvalidConnectState.make();

        return [
          AttemptStarted.make({
            workspaceId: cmd.workspaceId,
            platform: cmd.platform,
            login: cmd.login,
            instance: cmd.instance,
            accountId: cmd.accountId,
            startedBy: actor.userId,
            expiresAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) + attemptLifetime),
          }),
        ];
      }),
      CompleteAttempt: Effect.fn(function* (s, cmd, { now }) {
        const actor = yield* CurrentActor;
        if (
          s._tag !== "Started" ||
          actor._tag !== "Member" ||
          actor.userId !== s.startedBy ||
          actor.workspaceId !== s.workspaceId ||
          cmd.platform !== s.platform ||
          !DateTime.isLessThan(now, s.expiresAt)
        ) {
          return yield* InvalidConnectState.make();
        }

        return [AttemptCompleted.make()];
      }),
      ExpireAttempt: (s) => (s._tag === "Started" ? [AttemptExpired.make()] : []),
    },
    evolve: {
      AttemptStarted: (_, e) => ({
        _tag: "Started" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        instance: e.instance,
        accountId: e.accountId,
        startedBy: e.startedBy,
        expiresAt: e.expiresAt,
      }),
      AttemptCompleted: (s) => (s._tag === "Started" ? { ...s, _tag: "Ended" as const } : s),
      AttemptExpired: (s) => (s._tag === "Started" ? { ...s, _tag: "Ended" as const } : s),
    },
    reply: {
      StartAttempt: (s) => ({
        expiresAt: s._tag === "Absent" ? DateTime.makeUnsafe(0) : s.expiresAt,
      }),
      CompleteAttempt: (s) =>
        s._tag === "Absent"
          ? {
              workspaceId: WorkspaceId.make(""),
              platform: "mastodon" as const,
              login: null,
              instance: null,
              accountId: null,
            }
          : {
              workspaceId: s.workspaceId,
              platform: s.platform,
              login: s.login,
              instance: s.instance,
              accountId: s.accountId,
            },
    },
    transitions: {
      /** A sign-in is finished once: an ended one never starts again. */
      EndedStaysEnded: ({ before, after }) => before._tag !== "Ended" || after._tag === "Ended",
    },
  },
  { description: "A member's sign-in on a platform, between leaving Peal and coming back." },
) {}
