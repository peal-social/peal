import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberActing } from "../Acting.ts";
import { Marking } from "../Comment/Marking.projection.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readInbox } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { Schedule } from "./Schedule.projection.ts";
import { ThreadId } from "./Thread.id.ts";
import { InboxThreadStatus, ThreadIndex, ThreadRow, ThreadStatus } from "./ThreadIndex.ts";

/**
 * The caller's workspace's threads, newest post first, each with how many
 * comments wait: every one, or those of one status or social account,
 * those with a comment waiting, or the one `threadId` names (none when it
 * is not the workspace's).
 */
export class Threads extends Domain.Query(
  "Threads",
  {
    input: {
      status: Schema.optionalKey(ThreadStatus),
      socialAccountId: Schema.optionalKey(SocialAccountId),
      threadId: Schema.optionalKey(ThreadId),
      postId: Schema.optionalKey(PostId),
      platformPostId: Schema.optionalKey(Schema.String),
      platform: Schema.optionalKey(Platform),
      isAd: Schema.optionalKey(Schema.Boolean),
      adId: Schema.optionalKey(Schema.String),
      minComments: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
      since: Schema.optionalKey(Schema.DateTimeUtc),
      inboxStatus: Schema.optionalKey(InboxThreadStatus),
      waiting: Schema.optionalKey(Schema.Boolean),
    },
    success: ThreadRow,
    paged: true,
    waitsFor: [Schedule, Marking],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the workspace's threads (the comments under one post on one social account), newest post first: whether each is still read, how many comments it holds and how many wait for an answer. Filters by status, social account, a thread's id, or threads with a comment waiting. Needs inbox:read.",
  },
) {}

export const ThreadsLive = Threads.toLayer(
  Effect.gen(function* () {
    const index = yield* ThreadIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* MissingPermission.make({ permission: readInbox });
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(actor.workspaceId, input, { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
