import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { Automation } from "../src/Automation/Automation.aggregate.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import type { CommentFact } from "../src/Comment/CommentStore.ts";
import { type CommentFacts, Facts } from "../src/Comment/Facts.context.ts";
import { replyIdOf } from "../src/Comment/Reply.id.ts";
import { Gate } from "../src/Gate.external.ts";
import { Inbox, InboxHandlers } from "../src/Inbox.model.ts";
import { memoryInbox } from "../src/Memory.ts";
import type { Platform } from "../src/Platform.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { ThreadAdded } from "../src/SocialAccount/ThreadAdded.event.ts";
import { windowEndOf } from "../src/Thread/Cadence.ts";
import { ThreadFollowed } from "../src/Thread/FollowThread.command.ts";
import { Thread } from "../src/Thread/Thread.aggregate.ts";
import { ThreadId } from "../src/Thread/Thread.id.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";

// Synthetic ids and text only.

export const at = (iso: string) => DateTime.makeUnsafe(iso);

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const userId = UserId.make("user-of-ws-1");
export const mastodon = SocialAccountId.make("social-account-mastodon");
export const bluesky = SocialAccountId.make("social-account-bluesky");
export const postId = PostId.make("post-1");
export const threadId = ThreadId.make("target-1");
export const c1 = CommentId.make("comment-1");
export const c2 = CommentId.make("comment-2");
export const c3 = CommentId.make("comment-3");
export const r1 = replyIdOf(c1, 1);
export const r2 = replyIdOf(c1, 2);
export const a1 = AutomationId.make("automation-1");
export const a2 = AutomationId.make("automation-2");

export const thread = Thread.ref(threadId);
export const comment = Comment.ref(c1);
export const socialAccount = SocialAccount.ref(mastodon);
export const workspace = Workspace.ref(ws);
export const automation = Automation.ref(a1);

/** Noon on the day the post went live. */
export const published = "2026-11-30T12:00:00Z";

export const answerer = ["inbox:read", "inbox:reply"];
export const reader = ["inbox:read"];

export const as = (
  permissions: ReadonlyArray<string>,
  via?: Credential,
  workspaceId: string = ws,
  user = "user-of-ws-1",
) => Story.provide(CurrentActor, member(workspaceId, permissions, user, via));

export const known = (
  overrides: Partial<Extract<CommentFacts, { _tag: "Known" }>> = {},
): CommentFacts => ({
  _tag: "Known",
  workspaceId: ws,
  socialAccountId: mastodon,
  threadId,
  platform: "mastodon",
  shown: true,
  replying: "available",
  moderating: "available",
  maxLength: 500,
  writtenAt: at("2026-11-30T12:05:00Z"),
  fromSocialAccount: false,
  privateReplying: "available",
  messagesOn: true,
  applications: [],
  ...overrides,
});

/** What the `Lookup` middleware would have read of the comment. */
export const facts = (value: CommentFacts = known()) => Story.provide(Facts, value);

/** A comment as the collector wrote it to the store. */
export const fact = (
  commentId: CommentId,
  text: string,
  overrides: Partial<CommentFact> = {},
): CommentFact => ({
  commentId,
  threadId,
  workspaceId: ws,
  socialAccountId: mastodon,
  platformCommentId: `status-${commentId}`,
  parentId: null,
  author: {
    platformId: `person-of-${commentId}`,
    handle: `@person-${commentId}`,
    displayName: null,
  },
  authorKey: `key-of-${commentId}`,
  fromSocialAccount: false,
  text,
  permalink: null,
  writtenAt: at("2026-11-30T12:05:00Z"),
  receivedAt: at("2026-11-30T12:10:00Z"),
  shown: true,
  expiredAt: null,
  ...overrides,
});

/** A story runner over a fresh store holding `seed`, with the people `gone` names no longer able to answer. */
export const makeStory = (
  seed: ReadonlyArray<CommentFact> = [],
  gone: ReadonlySet<string> = new Set(),
) => {
  const memory = memoryInbox(gone);
  for (const row of seed) memory.comments.set(row.commentId, row);
  // What the inbox told the other models, in order.
  const told: Array<Fact> = [];
  const story = Story.make(Inbox, {
    layer: InboxHandlers.pipe(
      Layer.provide(memory.layer),
      Layer.provide(
        Layer.succeed(
          Announcements,
          Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
        ),
      ),
    ),
    stub: [Gate, Allowance],
  });
  return { story, rows: memory.comments, reviewCalls: memory.reviewCalls, memory, told };
};

/** The history of a thread followed at `published` on `platform`. */
export const followed = (
  platform: Platform = "mastodon",
  socialAccountId: SocialAccountId = mastodon,
) =>
  [
    Story.given(
      thread,
      ThreadFollowed.make({
        workspaceId: ws,
        socialAccountId,
        postId,
        platformPostId: "status-post-1",
        platform,
        publishedAt: at(published),
        windowEndsAt: windowEndOf(at(published)),
        nextReadAt: at(published),
      }),
    ),
    Story.given(
      SocialAccount.ref(socialAccountId),
      ThreadAdded.make({ threadId, workspaceId: ws, platform }),
    ),
    Story.given(workspace, SocialAccountAdded.make({ socialAccountId })),
  ] as const;
