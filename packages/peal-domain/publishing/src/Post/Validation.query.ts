import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { admissionOf } from "../Approval/Admission.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { subjectOf } from "../Approval/Subject.ts";
import { Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { createPosts } from "../Permissions.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { Known } from "../Rules/Known.context.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { When } from "../Schedule/Schedule.ts";
import { Content } from "./Content.ts";
import { Destinations } from "./CreatePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { Verdict, verdictOf } from "./Verdict.ts";

/**
 * Check a post without saving it, every problem at once (`Verdict`), by
 * the rules a save applies: a draft's (`when` null) or, with a time, those
 * `SendPost`, `SchedulePost` and `RevisePost` apply: empty parts, social
 * accounts and files the workspace does not have, what each platform
 * refuses, the time, the queue's slot, posts sending the same content near
 * that time, and whether it would wait for an approval. `postId` names the
 * post a save would change (the one the composer edits), or the one it
 * would make: a post never clashes with itself, and keeps its own slot.
 * Nothing is recorded, claimed or held. An import checks each of its rows
 * with it (a dry run), and its rows against each other with
 * `Import/Batch.repeatsWithin`.
 */
export class Validation extends Domain.Query(
  "Validation",
  {
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      content: Content,
      targets: Destinations,
      when: Schema.NullOr(When),
      queueId: Schema.NullOr(QueueId),
      allowDuplicate: Schema.Boolean,
    },
    success: Verdict,
    middleware: [Session, LookUp],
    rejects: [MissingPermission],
  },
  {
    description:
      "Checks a post without saving it and answers every problem at once: empty parts, unknown social accounts and files, what each platform refuses, the time, the queue's slot, posts with the same content near that time, and whether it would wait for an approval. Null `when` checks it as a draft. The plan's room is not asked. Needs post:create.",
  },
) {}

/**
 * A member who may write posts in the workspace; with a time, one who may
 * give it one (or ask for an approval), as the save would require.
 */
export const ValidationLive = Validation.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const settings = yield* Settings;
    const queues = yield* Queue;
    const fingerprints = yield* Fingerprints;

    return Effect.fn(function* (input) {
      yield* memberWith(createPosts, input.workspaceId);
      const now = yield* DateTime.now;
      const facts = yield* Known;
      const post = yield* posts.get(Post.ref(input.postId));
      const own =
        post._tag === "Created" && post.workspaceId === input.workspaceId ? post : undefined;
      const timed = input.when !== null;
      const approvals = timed
        ? (yield* settings.get(Settings.ref(input.workspaceId))).approvals
        : "never";
      const awaitsApproval = timed
        ? (yield* admissionOf(
            approvals,
            input.workspaceId,
            subjectOf(input.content, input.targets),
            own?.approvedSubject ?? null,
          )).admission === "held"
        : false;
      const queue =
        input.queueId === null ? undefined : yield* queues.get(Queue.ref(input.queueId));
      const kept =
        timed && !input.allowDuplicate
          ? yield* Effect.forEach(
              input.targets,
              (target) =>
                Effect.map(fingerprints.get(Fingerprints.ref(target.socialAccountId)), (state) => ({
                  socialAccountId: target.socialAccountId,
                  state,
                })),
              { concurrency: 1 },
            )
          : [];

      return verdictOf({
        postId: input.postId,
        workspaceId: input.workspaceId,
        content: input.content,
        targets: input.targets,
        when: input.when,
        queueId: input.queueId,
        allowDuplicate: input.allowDuplicate,
        post,
        queue,
        fingerprints: kept,
        facts,
        awaitsApproval,
        now,
      });
    });
  }),
);
