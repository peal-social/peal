import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PublishingHost } from "peal-ai/Hosts";
import type { Change } from "peal-domain-agent/Approval/Change";
import { ChangeRefused, Changes, SubjectChanged, Unshowable } from "peal-domain-agent/Approval/Changes.external";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { sha256 } from "peal-domain-publishing/Post/Sha256";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import type { Actor } from "peal-domain-shared/Actor";
import { Session } from "peal-domain-shared/Session.middleware";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberNow, trusting } from "./Acting.ts";

/** The most of a part's text the person is shown in a change, so the page stays readable; the digest covers all of it. */
const shownText = 2000;

/** What the person reads of a change: the change, then all of what it acts on. Never the agent's words. */
const summaryOf = (change: Change, post: Extract<PostState, { readonly _tag: "Created" }>): string => {
  const what =
    change._tag === "SchedulePost"
      ? `Give the post ${change.postId} the time ${DateTime.formatIso(change.at)} (UTC).`
      : `Take the time back from the post ${change.postId}: it becomes a draft again.`;
  const parts = post.content.parts.map((part, index) => {
    const text = part.text.length > shownText ? `${part.text.slice(0, shownText)}…` : part.text;
    const files = part.media.length === 0 ? "" : ` With ${part.media.length} file${part.media.length === 1 ? "" : "s"}.`;
    return `Part ${index + 1}: “${text}”.${files}`;
  });
  const accounts = `It goes to ${post.targets.length} social account${post.targets.length === 1 ? "" : "s"}.`;
  return [what, accounts, ...parts].join("\n");
};

/** The digest of what the person is shown and of the post it reads, as it stands. */
const digestOf = (summary: string, post: Extract<PostState, { readonly _tag: "Created" }>): string =>
  sha256(`${summary}\n${JSON.stringify({ content: post.content, targets: post.targets, status: post.status, revision: post.revision })}`);

/**
 * Whether the post reads as the change leaves it: its time at the change's
 * instant (waiting for it, for an approval, or gone out at it), or a draft.
 */
const madeOn = (change: Change, post: Extract<PostState, { readonly _tag: "Created" }>): boolean => {
  if (change._tag === "UnschedulePost") return post.status._tag === "Draft";
  const { status } = post;
  return (
    (status._tag === "Scheduled" || status._tag === "PendingApproval" || status._tag === "Publishing" || status._tag === "Finished") &&
    DateTime.Equivalence(status.schedule.at, change.at)
  );
};

/**
 * The agent model's `Changes`, over publishing's member Api, in process:
 *
 * - `show` reads the post as the person may read it now (`Details`, with
 *   what their role holds) and answers what the change does, with all of
 *   the post's parts, and the SHA-256 of that text and of the post's
 *   content, targets, status and revision. A post that does not read, or
 *   not for them, is `Unshowable` with publishing's reason. Its version is
 *   the post's revision, which giving it a time or taking it back raises.
 * - `apply` reads the person again (gone: `ChangeRefused`) and shows the
 *   change again as them. At the confirmed revision it compares digests
 *   (`SubjectChanged` when the post moved since); past it, the post must
 *   read as the change leaves it (`madeOn`): an earlier run made it, and
 *   stopped before the agent model recorded so. Then it sends
 *   `SchedulePost` (an instant, in UTC) or `UnschedulePost` as them, with
 *   their permissions now, under the approval's command id, so a change
 *   applied twice is made once: sent again, it answers the first receipt.
 *   Publishing's refusal is `ChangeRefused` with its tag.
 *
 * Between the second read and the command a member could still edit the
 * post: publishing's commands take no expected revision yet (see the
 * report); the old server held the post's lock across both.
 */
export const ChangesLive = Changes.toLayer(
  Effect.gen(function* () {
    const host = yield* PublishingHost;
    const accessContext = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();

    const publishingAs = (actor: Actor) =>
      Effect.flatMap(Layer.build(Domain.protocolInProcess(PublishingApi)), (protocol) =>
        Effect.provide(PublishingApi.client, protocol),
        // The host's context holds publishing's internals and middleware, which its type cannot name.
      ).pipe(Effect.provideService(Session, trusting(actor)), Effect.provideContext(host as Context.Context<any>));

    const personNow = (workspaceId: WorkspaceId, userId: UserId) =>
      memberNow({ _tag: "Member", workspaceId, userId, permissions: [] }).pipe(Effect.provide(accessContext));

    const read = (actor: Actor, change: Change) =>
      Effect.scoped(
        Effect.gen(function* () {
          const publishing = yield* publishingAs(actor);
          const post = yield* publishing.Details.get(change.postId).pipe(
            Effect.mapError((rejection) => new Unshowable({ reason: rejection._tag })),
          );
          if (post === null || post._tag !== "Created") return yield* new Unshowable({ reason: "PostNotFound" });
          const summary = summaryOf(change, post);
          return { summary, digest: digestOf(summary, post), version: post.revision, workspaceId: post.workspaceId, post };
        }),
      );

    return {
      show: ({ workspaceId, userId, change }) =>
        Effect.gen(function* () {
          const actor = yield* personNow(workspaceId, userId);
          if (Option.isNone(actor)) return yield* new Unshowable({ reason: "WorkspaceNotFound" });
          const shown = yield* read(actor.value, change);
          if (shown.workspaceId !== workspaceId) return yield* new Unshowable({ reason: "PostNotFound" });
          return { summary: shown.summary, digest: shown.digest, version: shown.version };
        }),
      apply: ({ change, actor, digest, version, commandId }) =>
        Effect.gen(function* () {
          const now = yield* memberNow(actor).pipe(Effect.provide(accessContext));
          if (Option.isNone(now) || now.value._tag !== "Member") return yield* new ChangeRefused({ reason: "WorkspaceNotFound" });
          const member = now.value;
          const shown = yield* read(member, change).pipe(Effect.mapError(() => new SubjectChanged()));
          // At the confirmed revision the change was not made (making it raises the revision): it must read as shown.
          // Past it, it was made by an earlier run under `commandId` when the post reads as the change leaves it,
          // and the command sent again answers that run's receipt; otherwise the post moved on, and nothing is done.
          const unmoved = shown.version === version;
          if (unmoved ? shown.digest !== digest : !madeOn(change, shown.post)) return yield* new SubjectChanged();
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
                  },
                  { commandId, consistency: "strong" },
                );
              } else {
                yield* publishing.UnschedulePost({ postId: change.postId }, { commandId, consistency: "strong" });
              }
            }),
          ).pipe(Effect.mapError((rejection) => new ChangeRefused({ reason: rejection._tag })));
          return {};
        }),
    };
  }),
);
