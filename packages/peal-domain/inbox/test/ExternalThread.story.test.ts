import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AnswerComment } from "../src/Automation/AnswerComment.command.ts";
import { Automation } from "../src/Automation/Automation.aggregate.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { AutomationStarted } from "../src/Automation/StartAutomation.command.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { ThreadAdded } from "../src/SocialAccount/ThreadAdded.event.ts";
import { FollowThread, ThreadFollowed } from "../src/Thread/FollowThread.command.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { TagThreadAsAd, ThreadMarkedAsAd } from "../src/Thread/TagThreadAsAd.command.ts";
import { Thread } from "../src/Thread/Thread.aggregate.ts";
import { ThreadId } from "../src/Thread/Thread.id.ts";
import { Threads } from "../src/Thread/Threads.query.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import {
  as,
  at,
  fact,
  makeStory,
  mastodon,
  postId,
  reader,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const externalThreadId = ThreadId.make("ext_synthetic_001");
const externalThread = Thread.ref(externalThreadId);
const adThreadId = ThreadId.make("ext_synthetic_ad_001");
const adThread = Thread.ref(adThreadId);
const externalCommentId = CommentId.make(`${externalThreadId}/ext-c-1`);
const facebook = SocialAccountId.make("social-account-facebook");
const facebookRef = SocialAccount.ref(facebook);
const publishedAt = "2026-11-30T12:00:00Z";
const windowEndsAt = "2026-12-30T12:00:00Z";

describe("external post and ad threads", () => {
  it.effect(
    "follows an external post (postId: null), emits PII-free CommentsReceived with postId: null, and filters by platformPostId",
    () =>
      Effect.gen(function* () {
        const { story, told } = makeStory([
          fact(externalCommentId, "How much does it cost?", {
            threadId: externalThreadId,
            socialAccountId: facebook,
            platformCommentId: "ext-c-1",
            writtenAt: at("2026-11-30T12:04:00Z"),
          }),
        ]);
        yield* story(
          Story.clock(publishedAt),
          Story.when(
            FollowThread.make({
              threadId: externalThreadId,
              workspaceId: ws,
              socialAccountId: facebook,
              postId: null,
              platformPostId: "fb-external-900",
              platform: "facebook",
              publishedAt: at(publishedAt),
            }),
          ),
          Story.replied({ followed: true }),
          Story.then(
            externalThread,
            ThreadFollowed.make({
              workspaceId: ws,
              socialAccountId: facebook,
              postId: null,
              platformPostId: "fb-external-900",
              platform: "facebook",
              publishedAt: at(publishedAt),
              windowEndsAt: at(windowEndsAt),
              nextReadAt: at(publishedAt),
            }),
          ),
          Story.then(
            facebookRef,
            ThreadAdded.make({
              threadId: externalThreadId,
              workspaceId: ws,
              platform: "facebook",
            }),
          ),
          Story.then(workspace, SocialAccountAdded.make({ socialAccountId: facebook })),
          Story.clock("2026-11-30T12:05:00Z"),
          Story.when(
            RecordRead.make({
              threadId: externalThreadId,
              result: {
                _tag: "Read",
                complete: true,
                seen: [externalCommentId],
                refreshBy: null,
              },
            }),
          ),
          Story.replied({ kept: true }),
          Story.then(
            externalThread,
            ThreadRead.make({
              complete: true,
              received: [externalCommentId],
              nextReadAt: at("2026-11-30T12:15:00Z"),
              refreshBy: null,
            }),
          ),
          as(reader),
          Story.query(Threads, { platformPostId: "fb-external-900" }, (page) => {
            if (page.entries.length !== 1)
              throw new Error(`expected 1 thread, got ${page.entries.length}`);
            const [row] = page.entries;
            if (row?.postId !== null || row?.isAd !== false || row?.adId !== null) {
              throw new Error(`unexpected thread row: ${JSON.stringify(row)}`);
            }
          }),
        );
        assert.strictEqual(told.length, 1);
        assert.deepStrictEqual(told[0], {
          _tag: "CommentsReceived",
          eventId: `Thread/${externalThreadId}:2`,
          workspaceId: ws,
          occurredAt: at("2026-11-30T12:05:00Z"),
          socialAccountId: facebook,
          threadId: externalThreadId,
          postId: null,
          commentIds: [externalCommentId],
        });
      }),
  );

  it.effect("tags a followed thread as an ad idempotently and filters by isAd and adId", () =>
    makeStory().story(
      Story.clock(publishedAt),
      Story.given(
        adThread,
        ThreadFollowed.make({
          workspaceId: ws,
          socialAccountId: facebook,
          postId: null,
          platformPostId: "fb-page-1_adpost-77",
          platform: "facebook",
          publishedAt: at(publishedAt),
          windowEndsAt: at(windowEndsAt),
          nextReadAt: at(publishedAt),
        }),
      ),
      Story.when(TagThreadAsAd.make({ threadId: adThreadId, adId: "meta-ad-77" })),
      Story.then(adThread, ThreadMarkedAsAd.make({ adId: "meta-ad-77" })),
      // Tagging again with the same adId is idempotent and records nothing.
      Story.when(TagThreadAsAd.make({ threadId: adThreadId, adId: "meta-ad-77" })),
      Story.then(adThread),
      as(reader),
      Story.query(Threads, { isAd: true, adId: "meta-ad-77" }, (page) => {
        if (page.entries.length !== 1)
          throw new Error(`expected 1 ad thread, got ${page.entries.length}`);
        const [row] = page.entries;
        if (row?.threadId !== adThreadId || !row?.isAd || row?.adId !== "meta-ad-77") {
          throw new Error(`unexpected ad row: ${JSON.stringify(row)}`);
        }
      }),
      Story.query(Threads, { isAd: false }, (page) => {
        if (page.entries.length !== 0)
          throw new Error(`expected 0 organic threads, got ${page.entries.length}`);
      }),
    ),
  );

  it.effect("post-scoped automations skip external threads (postId: null)", () => {
    const postAutoId = AutomationId.make("auto-post-ext");
    const postAuto = Automation.ref(postAutoId);
    return makeStory().story(
      Story.clock(publishedAt),
      Story.given(
        postAuto,
        AutomationStarted.make({
          workspaceId: ws,
          scope: { _tag: "Post", postId },
          keywords: ["pricing"],
          reply: "Post-scoped reply",
          startedBy: userId,
        }),
      ),
      Story.when(
        AnswerComment.make({
          automationId: postAutoId,
          commentId: externalCommentId,
          threadId: externalThreadId,
          workspaceId: ws,
          socialAccountId: mastodon,
          postId: null,
          writtenAt: at("2026-11-30T12:05:00Z"),
          authorKey: "author-1",
        }),
      ),
      Story.then(postAuto),
    );
  });
});
