import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Gate } from "../src/Gate.external.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { ThreadAdded } from "../src/SocialAccount/ThreadAdded.event.ts";
import { Due } from "../src/Thread/Due.query.ts";
import { EndThread } from "../src/Thread/EndThread.command.ts";
import { FollowThread, ThreadFollowed } from "../src/Thread/FollowThread.command.ts";
import { NudgeThread, ThreadNudged } from "../src/Thread/NudgeThread.command.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { Thread } from "../src/Thread/Thread.aggregate.ts";
import { ThreadId } from "../src/Thread/Thread.id.ts";
import { ThreadEnded } from "../src/Thread/ThreadEnded.event.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import { at, makeStory, postId, workspace, ws } from "./fixtures.ts";

// Synthetic ids only.

const threadId = ThreadId.make("tgt-nudge-1");
const thread = Thread.ref(threadId);
const instagram = SocialAccountId.make("sa-ig-nudge-1");
const instagramRef = SocialAccount.ref(instagram);
const publishedAt = "2026-12-09T12:00:00Z";
const windowEndsAt = "2027-01-08T12:00:00Z";

describe("NudgeThread and ThreadRefresh", () => {
  it.effect(
    "nudging a followed thread moves nextReadAt to now, triggers Gate.readThread on the runner, and ignores ended threads",
    () =>
      Effect.gen(function* () {
        const { story } = makeStory();
        yield* story(
          Story.clock(publishedAt),
          Story.when(
            FollowThread.make({
              threadId,
              workspaceId: ws,
              socialAccountId: instagram,
              postId,
              platformPostId: "ig-media-100",
              platform: "instagram",
              publishedAt: at(publishedAt),
            }),
          ),
          Story.then(
            thread,
            ThreadFollowed.make({
              workspaceId: ws,
              socialAccountId: instagram,
              postId,
              platformPostId: "ig-media-100",
              platform: "instagram",
              publishedAt: at(publishedAt),
              windowEndsAt: at(windowEndsAt),
              nextReadAt: at(publishedAt),
            }),
          ),
          Story.then(
            instagramRef,
            ThreadAdded.make({ threadId, workspaceId: ws, platform: "instagram" }),
          ),
          Story.then(workspace, SocialAccountAdded.make({ socialAccountId: instagram })),
          // First read moves nextReadAt forward by 10 minutes.
          Story.when(
            RecordRead.make({
              threadId,
              result: { _tag: "Read", complete: true, seen: [], refreshBy: null },
            }),
          ),
          Story.then(
            thread,
            ThreadRead.make({
              complete: true,
              received: [],
              nextReadAt: at("2026-12-09T12:10:00Z"),
              refreshBy: null,
            }),
          ),
          // 1 minute later a webhook arrives: NudgeThread brings nextReadAt to 12:01 and calls Gate.readThread.
          Story.advance("1 minute"),
          Story.when(NudgeThread.make({ threadId })),
          Story.then(
            thread,
            ThreadNudged.make({
              workspaceId: ws,
              socialAccountId: instagram,
              platform: "instagram",
              platformPostId: "ig-media-100",
              nextReadAt: at("2026-12-09T12:01:00Z"),
            }),
          ),
          Story.call(Gate.readThread, {
            threadId,
            workspaceId: ws,
            socialAccountId: instagram,
            platform: "instagram",
            platformPostId: "ig-media-100",
          }),
          Story.succeed(Gate.readThread, {}),
          Story.query(Due, { before: at("2026-12-09T12:01:00Z"), limit: 10 }, (rows) => {
            assert.strictEqual(rows.length, 1);
            assert.strictEqual(rows[0]?.threadId, threadId);
          }),
          // Ended threads ignore NudgeThread and never call Gate.readThread.
          Story.when(EndThread.make({ threadId, reason: "removed" })),
          Story.then(thread, ThreadEnded.make({ reason: "removed" })),
          Story.when(NudgeThread.make({ threadId })),
          Story.query(Due, { before: at("2026-12-09T12:05:00Z"), limit: 10 }, (rows) => {
            assert.strictEqual(rows.length, 0);
          }),
        );
      }),
  );
});
