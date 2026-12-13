import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PublishingHost } from "peal-ai/Hosts";
import type { Change } from "peal-domain-agent/Approval/Change";
import {
  ChangeRefused,
  Changes,
  SubjectChanged,
  Unshowable,
} from "peal-domain-agent/Approval/Changes.external";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { readPosts } from "peal-domain-publishing/Permissions";
import { stateDigestOf, type PostState } from "peal-domain-publishing/Post/PostState";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberNow, trusting } from "./Acting.ts";

/** The most of a part's text the person is shown in a change, so the page stays readable; the digest covers all of it. */
const shownText = 2000;

/** What the person reads of a change: the change, then all of what it acts on. Never the agent's words. */
const summaryOf = (
  change: Change,
  post: Extract<PostState, { readonly _tag: "Created" }>,
): string => {
  const what =
    change._tag === "SchedulePost"
      ? `Give the post ${change.postId} the time ${DateTime.formatIso(change.at)} (UTC).`
      : `Take the time back from the post ${change.postId}: it becomes a draft again.`;
  const parts = post.content.parts.map((part, index) => {
    const text = part.text.length > shownText ? `${part.text.slice(0, shownText)}…` : part.text;
    const files =
      part.media.length === 0
        ? ""
        : ` With ${part.media.length} file${part.media.length === 1 ? "" : "s"}.`;
    return `Part ${index + 1}: “${text}”.${files}`;
  });
  const accounts = `It goes to ${post.targets.length} social account${post.targets.length === 1 ? "" : "s"}.`;
  return [what, accounts, ...parts].join("\n");
};

/**
 * The agent model's `Changes`, over publishing's in-process Apis:
 *
 * - `show` reads the post's live aggregate state (`PostSnapshot`, never the
 *   lagging `Details` view) after checking that the person may read it
 *   (`post:read` in the post's workspace), and answers what the change does,
 *   with all of the post's parts, and the canonical SHA-256 `stateDigestOf`
 *   the post's content, targets, status, revision, and link-shortening flag.
 *   A post that does not read, or not for them, is `Unshowable` with
 *   publishing's reason. Its version is the post's revision, which giving it a
 *   time or taking it back raises.
 * - `apply` reads the person again (gone: `ChangeRefused`) and sends
 *   `SchedulePost` (an instant, in UTC) or `UnschedulePost` directly as them,
 *   with their permissions now, under the approval's `commandId` and with the
 *   atomic commit-time guards `expectedRevision: version` and
 *   `expectedDigest: digest`.
 *   - If an earlier run already committed under `commandId` and stopped before
 *     the agent model settled the approval, publishing replays the stored
 *     success receipt first — even if a member subsequently edited or
 *     unscheduled the post — so `apply` succeeds and settles as `Applied`.
 *   - If no earlier run committed and the post moved concurrently (or was
 *     deleted), publishing atomically rejects with `PostChanged` (or
 *     `PostNotFound`) before mutating the post, which `apply` maps to
 *     `SubjectChanged`, never scheduling or unscheduling unapproved content.
 *   - Transient `RpcClientError` and post-commit `ConsistencyTimeout` die so
 *     `Application.policy` retries under the same `commandId` (replaying any
 *     committed receipt) rather than terminally settling `Refused`.
 *   - Any other publishing refusal is `ChangeRefused` with its tag.
 */
export const ChangesLive = Changes.toLayer(
  Effect.gen(function* () {
    const host = yield* PublishingHost;
    const accessContext = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();

    const publishingAs = (actor: Actor) =>
      PublishingApi.pipe(
        Domain.protocolInProcess,
        Layer.build,
        Effect.flatMap((protocol) => Effect.provide(PublishingApi.client, protocol)),
        Effect.provideService(Session, trusting(actor)),
        Effect.provideContext(host as Context.Context<any>),
      );

    const publishingInternal = PublishingInternalApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(PublishingInternalApi.client, protocol)),
      Effect.provideContext(host as Context.Context<any>),
    );

    const personNow = (workspaceId: WorkspaceId, userId: UserId) =>
      memberNow({ _tag: "Member", workspaceId, userId, permissions: [] }).pipe(
        Effect.provide(accessContext),
      );

    const read = (actor: Actor, change: Change) =>
      Effect.scoped(
        Effect.gen(function* () {
          const internal = yield* publishingInternal;
          const post = yield* internal.PostSnapshot({ postId: change.postId }).pipe(Effect.orDie);
          if (post._tag !== "Created") return yield* Unshowable.make({ reason: "PostNotFound" });
          yield* memberWith(readPosts, post.workspaceId).pipe(
            Effect.provideService(CurrentActor, actor),
            Effect.mapError((rejection) => Unshowable.make({ reason: rejection._tag })),
          );

          const summary = summaryOf(change, post);
          return {
            summary,
            digest: stateDigestOf(post),
            version: post.revision,
            workspaceId: post.workspaceId,
          };
        }),
      );

    return {
      show: ({ workspaceId, userId, change }) =>
        Effect.gen(function* () {
          const actor = yield* personNow(workspaceId, userId);
          if (Option.isNone(actor)) return yield* Unshowable.make({ reason: "WorkspaceNotFound" });
          const shown = yield* read(actor.value, change);
          if (shown.workspaceId !== workspaceId)
            return yield* Unshowable.make({ reason: "PostNotFound" });

          return { summary: shown.summary, digest: shown.digest, version: shown.version };
        }),
      apply: ({ change, actor, digest, version, commandId }) =>
        Effect.gen(function* () {
          const now = yield* memberNow(actor).pipe(Effect.provide(accessContext));
          if (Option.isNone(now) || now.value._tag !== "Member")
            return yield* ChangeRefused.make({ reason: "WorkspaceNotFound" });
          const member = now.value;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const publishing = yield* publishingAs(member);
              if (change._tag === "SchedulePost") {
                yield* publishing.SchedulePost(
                  {
                    postId: change.postId,
                    workspaceId: member.workspaceId,
                    when: { _tag: "Instant", at: change.at, timeZone: TimeZone.make("UTC") },
                    queueId: null,
                    expectedRevision: version,
                    expectedDigest: digest,
                  },
                  { commandId, consistency: "strong" },
                );
              } else {
                yield* publishing.UnschedulePost(
                  {
                    postId: change.postId,
                    expectedRevision: version,
                    expectedDigest: digest,
                  },
                  { commandId, consistency: "strong" },
                );
              }
            }),
          ).pipe(
            Effect.catchTags({
              // Transient transport errors and post-commit view timeouts must
              // die so `Application.policy` retries under the same `commandId`
              // (replaying any committed receipt) instead of settling `Refused`.
              RpcClientError: Effect.die,
              ConsistencyTimeout: Effect.die,
              // The id was the approval's, sent by an earlier run with this very change: it was made.
              CommandIdReused: () => Effect.void,
            }),
            Effect.mapError((rejection) =>
              rejection._tag === "PostChanged" || rejection._tag === "PostNotFound"
                ? SubjectChanged.make()
                : ChangeRefused.make({ reason: rejection._tag }),
            ),
          );

          return {};
        }),
    };
  }),
);
