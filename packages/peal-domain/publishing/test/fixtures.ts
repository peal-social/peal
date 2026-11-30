import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import { member } from "peal-domain-shared/Actor";
import { ChannelId } from "peal-domain-shared/Channel.id";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../src/Allowance/Claim.context.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PublishingStarted } from "../src/Post/StartPublishing.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { PublishingHandlers, Publishing } from "../src/Publishing.model.ts";
import { Month, type Schedule } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { roundIdOf } from "../src/Send/Round.id.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";

// Synthetic ids and text only.

export const story = Story.make(Publishing, { layer: PublishingHandlers, stub: [Platform, Allowance] });

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const postId = PostId.make("post-1");
export const post = Post.ref(postId);
export const author = UserId.make("user-of-ws-1");

export const mastodon = ChannelId.make("account-mastodon");
export const bluesky = ChannelId.make("account-bluesky");
export const t1 = PostTargetId.make("target-1");
export const t2 = PostTargetId.make("target-2");
export const oneTarget: ReadonlyArray<Destination> = [{ targetId: t1, accountId: mastodon }];
export const twoTargets: ReadonlyArray<Destination> = [
  { targetId: t1, accountId: mastodon },
  { targetId: t2, accountId: bluesky },
];

export const paris = TimeZone.make("Europe/Paris");
export const utc = TimeZone.make("UTC");

export const text = (body: string): Content => ({ parts: [{ text: body, media: [], delaySeconds: 0 }] });
export const hello = text("Hello from a synthetic workspace");
export const thread: Content = {
  parts: [
    { text: "First part", media: [], delaySeconds: 0 },
    { text: "Second part", media: [], delaySeconds: 60 },
  ],
};

export const at = (iso: string) => DateTime.makeUnsafe(iso);
export const scheduleAt = (iso: string, timeZone: TimeZone = paris): Schedule => ({ at: at(iso), timeZone });

export const november = Month.make("2026-11");
export const granted = (month: Month = november) => Story.provide(AllowanceClaim, { _tag: "Granted", month });
export const refused = (reason: "monthFull" | "overPlan", month: Month = november) =>
  Story.provide(AllowanceClaim, { _tag: "Refused", month, reason });

export const scheduler = ["post:read", "post:create", "post:update", "post:delete", "post:schedule"];
export const contributor = ["post:read", "post:create", "post:update"];
export const reviewer = ["post:read", "post:approve"];

export const as = (permissions: ReadonlyArray<string>, userId = "user-of-ws-1", via?: Credential) =>
  Story.provide(CurrentActor, member(ws, permissions, userId, via));

export const created = (content: Content = hello, targets: ReadonlyArray<Destination> = oneTarget) =>
  new PostCreated({ workspaceId: ws, authorId: author, content, targets });

export const scheduled = (iso: string, revision = 1) =>
  new PostScheduled({
    schedule: scheduleAt(iso),
    revision,
    slot: null,
    month: Month.make(iso.slice(0, 7)),
    freed: { slot: null, month: null },
  });

export const started = (revision = 1) => new PublishingStarted({ revision });

export const round = (targetId = t1, n = 1) => roundIdOf(targetId, n);

type StatusName = "Draft" | "PendingApproval" | "Scheduled" | "Publishing" | "Finished" | "Cancelled" | "Deleted";

/** A post command's reply. */
export const standing = (status: StatusName, revision: number) => Story.replied({ status, revision });

/** The first call of a one-part post whose time came at `iso`. */
export const firstCall = new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" });

/** Answer the first call with an unknown outcome, and check the post ends unconfirmed. */
export const answeredUnknown = (iso: string) =>
  [
    Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
    Story.succeed(Platform.publish, { _tag: "Unknown", reason: "noResponse" }),
    Story.then(
      post,
      new CallEnded({
        targetId: t1,
        round: 1,
        part: 0,
        attempt: 1,
        outcome: { _tag: "Unknown", reason: "noResponse" },
        after: { _tag: "Stop" },
      }),
      new TargetSettled({
        targetId: t1,
        round: 1,
        settlement: { _tag: "Unconfirmed", reason: "noResponse", attemptedAt: DateTime.makeUnsafe(iso) },
      }),
      new PostFinished({ result: "unconfirmed" }),
    ),
  ] as const;
