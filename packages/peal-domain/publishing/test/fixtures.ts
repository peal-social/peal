import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../src/Allowance/Claim.context.ts";
import { Announcements } from "../src/Announcements.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { Notices } from "../src/Post/Notices.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import { PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PublishingStarted } from "../src/Post/StartPublishing.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { Watching } from "../src/Post/Watching.ts";
import { Webhooks } from "../src/Post/Webhooks.ts";
import { PublishingHandlers, Publishing } from "../src/Publishing.model.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import {
  type Facts,
  Known,
  type KnownSocialAccount,
  type KnownFile,
} from "../src/Rules/Known.context.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { Month, type Schedule } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { roundIdOf } from "../src/Send/Round.id.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";

// Synthetic ids and text only.

/** The models that hear of a post's rounds, answering at once: `Reactions.story.test.ts` records them instead. */
export const told = Layer.mergeAll(
  Layer.succeed(Webhooks, Webhooks.of({ settled: () => Effect.void })),
  Layer.succeed(Notices, Notices.of({ failed: () => Effect.void })),
  Layer.succeed(Watching, Watching.of({ follow: () => Effect.void, track: () => Effect.void })),
  Layer.succeed(Announcements, Announcements.of({ announce: () => Effect.void })),
);

export const story = Story.make(Publishing, {
  layer: PublishingHandlers.pipe(Layer.provide(MemoryPostIndex), Layer.provide(told)),
  stub: [Platform, Allowance, Files, Directory, Members, Reader, Likes, Responder, Lookups, Reach],
});

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const postId = PostId.make("post-1");
export const post = Post.ref(postId);
export const author = UserId.make("user-of-ws-1");

export const mastodon = SocialAccountId.make("social-account-mastodon");
export const bluesky = SocialAccountId.make("social-account-bluesky");
export const t1 = PostTargetId.make("target-1");
export const t2 = PostTargetId.make("target-2");
export const oneTarget: ReadonlyArray<Destination> = [{ targetId: t1, socialAccountId: mastodon }];
export const twoTargets: ReadonlyArray<Destination> = [
  { targetId: t1, socialAccountId: mastodon },
  { targetId: t2, socialAccountId: bluesky },
];

export const paris = TimeZone.make("Europe/Paris");
export const utc = TimeZone.make("UTC");

export const text = (body: string): Content => ({
  parts: [{ text: body, media: [], delaySeconds: 0 }],
});
export const hello = text("Hello from a synthetic workspace");
export const thread: Content = {
  parts: [
    { text: "First part", media: [], delaySeconds: 0 },
    { text: "Second part", media: [], delaySeconds: 60 },
  ],
};

export const at = (iso: string) => DateTime.makeUnsafe(iso);
export const scheduleAt = (iso: string, timeZone: TimeZone = paris): Schedule => ({
  at: at(iso),
  timeZone,
});

export const november = Month.make("2026-11");
export const granted = (month: Month = november) =>
  Story.provide(AllowanceClaim, { _tag: "Granted", month });
export const refused = (reason: "monthFull" | "overPlan", month: Month = november) =>
  Story.provide(AllowanceClaim, { _tag: "Refused", month, reason });

/** The workspace's social accounts as the social accounts model knows them: Mastodon and Bluesky. */
export const socialAccounts: ReadonlyArray<KnownSocialAccount> = [
  {
    socialAccountId: SocialAccountId.make("social-account-mastodon"),
    platform: "mastodon",
    login: null,
  },
  {
    socialAccountId: SocialAccountId.make("social-account-bluesky"),
    platform: "bluesky",
    login: null,
  },
  { socialAccountId: SocialAccountId.make("social-account-other"), platform: "x", login: null },
];

/** The social accounts and files a post names, as `LookUp` found them. */
export const known = (facts: Partial<Facts> = {}) =>
  Story.provide(Known, {
    socialAccounts: facts.socialAccounts ?? socialAccounts,
    files: facts.files ?? [],
    ...(facts.shortenLinks === undefined ? {} : { shortenLinks: facts.shortenLinks }),
  });

/** A ready file of the workspace's. */
export const file = (
  assetId: string,
  over: Partial<Omit<KnownFile, "assetId">> = {},
): KnownFile => ({
  assetId: MediaAssetId.make(assetId),
  type: "image/png",
  byteSize: 100_000,
  durationMs: null,
  width: 1200,
  height: 800,
  ...over,
});

export const scheduler = [
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
];
export const contributor = ["post:read", "post:create", "post:update"];
export const reviewer = ["post:read", "post:approve"];

export const as = (permissions: ReadonlyArray<string>, userId = "user-of-ws-1", via?: Credential) =>
  Story.provide(CurrentActor, member(ws, permissions, userId, via));

export const created = (
  content: Content = hello,
  targets: ReadonlyArray<Destination> = oneTarget,
) => PostCreated.make({ workspaceId: ws, authorId: author, content, targets });

export const scheduled = (iso: string, revision = 1, scheduledBy: string = author) =>
  PostScheduled.make({
    schedule: scheduleAt(iso),
    revision,
    slot: null,
    month: Month.make(iso.slice(0, 7)),
    freed: { slot: null, month: null },
    scheduledBy: UserId.make(scheduledBy),
  });

export const started = (revision = 1) => PublishingStarted.make({ revision });

export const round = (targetId = t1, n = 1) => roundIdOf(targetId, n);

type StatusName =
  | "Draft"
  | "PendingApproval"
  | "Scheduled"
  | "Publishing"
  | "Finished"
  | "Cancelled"
  | "Deleted";

/** A post command's reply. */
export const standing = (status: StatusName, revision: number) =>
  Story.replied({ status, revision });

/** The first call of a one-part post whose time came at `iso`. */
export const firstCall = CallStarted.make({
  targetId: t1,
  round: 1,
  part: 0,
  attempt: 1,
  idempotencyKey: "target-1/1/0/1",
});

/** Answer the first call with an unknown outcome, and check the post ends unconfirmed. */
export const answeredUnknown = (iso: string) =>
  [
    Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
    Story.succeed(Platform.publish, { _tag: "Unknown", reason: "noResponse" }),
    Story.then(
      post,
      CallEnded.make({
        targetId: t1,
        round: 1,
        part: 0,
        attempt: 1,
        outcome: { _tag: "Unknown", reason: "noResponse" },
        after: { _tag: "Stop" },
      }),
      TargetSettled.make({
        targetId: t1,
        round: 1,
        settlement: {
          _tag: "Unconfirmed",
          reason: "noResponse",
          attemptedAt: DateTime.makeUnsafe(iso),
        },
      }),
      PostFinished.make({ result: "unconfirmed" }),
    ),
  ] as const;
