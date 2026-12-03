import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AutomationEnded } from "../src/Automation/AutomationEnded.event.ts";
import { AutomationStarted } from "../src/Automation/StartAutomation.command.ts";
import { ArchiveComment, CommentArchived } from "../src/Comment/ArchiveComment.command.ts";
import { CommentNotFound } from "../src/Comment/CommentNotFound.rejection.ts";
import { Handling } from "../src/Comment/Handling.view.ts";
import { CommentOpened, OpenComment } from "../src/Comment/OpenComment.command.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { AutomationAttached } from "../src/SocialAccount/AutomationAttached.event.ts";
import {
  SocialAccountGone,
  ForgetSocialAccount,
} from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { FollowThread } from "../src/Thread/FollowThread.command.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { ThreadEnded } from "../src/Thread/ThreadEnded.event.ts";
import { AutomationListed, AutomationUnlisted } from "../src/Workspace/AutomationListed.event.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Erasure } from "../src/Workspace/Erasure.saga.ts";
import {
  a1,
  socialAccount,
  answerer,
  as,
  at,
  automation,
  c1,
  comment,
  fact,
  facts,
  followed,
  known,
  makeStory,
  mastodon,
  otherWs,
  postId,
  published,
  r1,
  reader,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const { story: story0 } = makeStory();

const onSocialAccount = AutomationStarted.make({
  workspaceId: ws,
  scope: { _tag: "SocialAccount", socialAccountId: mastodon },
  keywords: ["price"],
  reply: "See the link in our bio!",
  startedBy: userId,
});

describe("a social account leaves its workspace", () => {
  it.effect(
    "its threads end, its automations end, and a platform that bounds keeping has its comments forgotten at once",
    () => {
      const { story, rows } = makeStory([fact(c1, "Nice video")]);
      return story(
        Story.clock(published),
        ...followed("youtube"),
        Story.given(automation, onSocialAccount),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        Story.given(socialAccount, AutomationAttached.make({ automationId: a1 })),
        Story.when(ForgetSocialAccount.make({ socialAccountId: mastodon })),
        Story.then(
          socialAccount,
          SocialAccountGone.make({ platform: "youtube", threads: [threadId], automations: [a1] }),
        ),
        Story.then(thread, ThreadEnded.make({ reason: "disconnected" })),
        Story.then(automation, AutomationEnded.make({ reason: "socialAccountGone" })),
        Story.then(workspace, AutomationUnlisted.make({ automationId: a1 })),
        Story.when(ForgetSocialAccount.make({ socialAccountId: mastodon })),
        Story.then(socialAccount),
        // Nothing of it is followed again.
        Story.when(
          FollowThread.make({
            threadId: "target-2" as typeof threadId,
            workspaceId: ws,
            socialAccountId: mastodon,
            postId,
            platformPostId: "status-post-1",
            platform: "youtube",
            publishedAt: at(published),
          }),
        ),
        Story.replied({ followed: false }),
      ).pipe(Effect.tap(() => Effect.sync(() => expect(rows.get(c1)?.text).toBe(""))));
    },
  );

  it.effect("on a platform that bounds nothing, its comments keep their retention", () => {
    const { story, rows } = makeStory([fact(c1, "Nice post")]);
    return story(
      Story.clock(published),
      ...followed(),
      Story.when(ForgetSocialAccount.make({ socialAccountId: mastodon })),
      Story.then(
        socialAccount,
        SocialAccountGone.make({ platform: "mastodon", threads: [threadId], automations: [] }),
      ),
      Story.then(thread, ThreadEnded.make({ reason: "disconnected" })),
    ).pipe(Effect.tap(() => Effect.sync(() => expect(rows.get(c1)?.text).toBe("Nice post"))));
  });

  it.effect("a read on its way when the social account left is not kept", () =>
    story0(
      Story.clock(published),
      ...followed(),
      Story.when(ForgetSocialAccount.make({ socialAccountId: mastodon })),
      Story.then(
        socialAccount,
        SocialAccountGone.make({ platform: "mastodon", threads: [threadId], automations: [] }),
      ),
      Story.then(thread, ThreadEnded.make({ reason: "disconnected" })),
      Story.when(
        RecordRead.make({
          threadId,
          result: { _tag: "Read", complete: true, seen: [c1], refreshBy: null },
        }),
      ),
      Story.replied({ kept: false }),
      Story.then(thread),
    ),
  );
});

describe("a workspace is erased", () => {
  it.effect(
    "its automations, threads, comments and replies go, the store with them, and nothing of it is followed again",
    () => {
      const { story, rows } = makeStory([fact(c1, "Nice post")]);
      return story(
        Story.clock(published),
        ...followed(),
        Story.given(automation, onSocialAccount),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        Story.when(
          RecordRead.make({
            threadId,
            result: { _tag: "Read", complete: true, seen: [c1], refreshBy: null },
          }),
        ),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:10:00Z"),
            refreshBy: null,
          }),
        ),
        Story.given(
          comment,
          ReplyWritten.make({
            replyId: r1,
            workspaceId: ws,
            socialAccountId: mastodon,
            threadId,
            text: "Thanks",
            authorId: userId,
            automationId: null,
          }),
        ),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(
          workspace,
          WorkspaceErased.make({ socialAccounts: [mastodon], automations: [a1] }),
        ),
        Story.saga(Erasure, ws, { _tag: "Completed", result: undefined }),
        Story.state(thread, { _tag: "Absent" }),
        Story.state(comment, { _tag: "Absent" }),
        Story.state(automation, { _tag: "Absent" }),
        Story.state(socialAccount, (s) => s.status === "unknown" && s.threads.length === 0),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(workspace),
        Story.when(
          FollowThread.make({
            threadId,
            workspaceId: ws,
            socialAccountId: mastodon,
            postId,
            platformPostId: "status-post-1",
            platform: "mastodon",
            publishedAt: at(published),
          }),
        ),
        Story.replied({ followed: false }),
        Story.then(thread),
      ).pipe(Effect.tap(() => Effect.sync(() => expect(rows.size).toBe(0))));
    },
  );
});

describe("archiving a comment", () => {
  it.effect("a comment is set aside and brought back; doing either twice records nothing", () =>
    story0(
      as(answerer),
      facts(),
      Story.when(ArchiveComment.make({ commentId: c1 })),
      Story.then(
        comment,
        CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
      ),
      Story.when(ArchiveComment.make({ commentId: c1 })),
      Story.then(comment),
      Story.when(OpenComment.make({ commentId: c1 })),
      Story.then(comment, CommentOpened.make()),
      Story.when(OpenComment.make({ commentId: c1 })),
      Story.then(comment),
      Story.view(Handling, comment, (s) => s._tag === "Known" && !s.archived),
    ),
  );

  it.effect("another workspace's comment, or one the store does not hold, is not found", () =>
    story0(
      as(answerer),
      facts(known({ workspaceId: otherWs })),
      Story.when(ArchiveComment.make({ commentId: c1 })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
      facts({ _tag: "Unknown" }),
      Story.when(OpenComment.make({ commentId: c1 })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
    ),
  );

  it.effect("a reader may not archive", () =>
    story0(
      as(reader),
      facts(),
      Story.when(ArchiveComment.make({ commentId: c1 })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );
});
