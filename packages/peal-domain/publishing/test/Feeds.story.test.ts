import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
import { ChangeFeed, FeedChanged } from "../src/Feeds/ChangeFeed.command.ts";
import { ClaimItem } from "../src/Feeds/ClaimItem.command.ts";
import { CreateFeed, FeedExists, FeedStarted, type Mode } from "../src/Feeds/CreateFeed.command.ts";
import type { Entry } from "../src/Feeds/Entry.ts";
import { Feed } from "../src/Feeds/Feed.aggregate.ts";
import { FeedId } from "../src/Feeds/Feed.id.ts";
import { FeedAddressRefused } from "../src/Feeds/FeedAddressRefused.rejection.ts";
import { FeedNotFound } from "../src/Feeds/FeedNotFound.rejection.ts";
import { nextReadAfter } from "../src/Feeds/FeedState.ts";
import { FeedTemplateInvalid } from "../src/Feeds/FeedTemplateInvalid.rejection.ts";
import {
  FeedFollowed,
  FeedReadsLimited,
  Follows,
  ReadAsked,
  TooManyFeeds,
  Unfollowed,
} from "../src/Feeds/Follows.aggregate.ts";
import { Item, ItemAbandoned, ItemClaimed, ItemRecorded } from "../src/Feeds/Item.aggregate.ts";
import { itemKeyOf, postIdOf } from "../src/Feeds/Item.id.ts";
import { FeedMoved, MoveFeed } from "../src/Feeds/MoveFeed.command.ts";
import { FeedPaused, PauseFeed } from "../src/Feeds/PauseFeed.command.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { ReadDue, ReadFeed } from "../src/Feeds/ReadFeed.command.ts";
import { FeedFailed, FeedRead, ItemsFound, RecordRead } from "../src/Feeds/RecordRead.command.ts";
import { FeedRemoved, RemoveFeed } from "../src/Feeds/RemoveFeed.command.ts";
import { FeedResumed, ResumeFeed } from "../src/Feeds/ResumeFeed.command.ts";
import { FeedStopped } from "../src/Feeds/StopFeed.command.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Members } from "../src/Post/Members.external.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { QueueId } from "../src/Queue/Slot.id.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import {
  socialAccounts,
  as,
  at,
  author,
  contributor,
  mastodon,
  scheduler,
  story,
  ws,
} from "./fixtures.ts";

// Synthetic ids, addresses and text only.

const feedId = FeedId.make("feed-1");
const feed = Feed.ref(feedId);
const follows = Follows.ref(ws);
const address = "https://blog.example.org/feed.xml";
const template = "{title}\n\n{link}";
const draftMode: Mode = { _tag: "Draft" };
const writer = ["post:read", "post:create"];

const create = (over: Partial<{ address: string; template: string; mode: Mode }> = {}) =>
  CreateFeed.make({
    feedId,
    workspaceId: ws,
    address: over.address ?? address,
    mode: over.mode ?? draftMode,
    socialAccounts: [{ socialAccountId: mastodon }],
    template: over.template ?? template,
  });

const started = (mode: Mode = draftMode) =>
  FeedStarted.make({
    workspaceId: ws,
    address,
    mode,
    socialAccounts: [{ socialAccountId: mastodon }],
    template,
    starter: { userId: author },
  });

const entry = (digest: string, over: Partial<Entry> = {}): Entry => ({
  digest,
  title: `Item ${digest}`,
  link: `https://blog.example.org/${digest}`,
  summary: null,
  picture: null,
  publishedAt: null,
  ...over,
});

const read = (items: ReadonlyArray<Entry>) =>
  ({ _tag: "Read", title: "A synthetic blog", etag: '"v1"', lastModified: null, items }) as const;

const readArgs = { feedId, workspaceId: ws, address };

// A feed added at 08:00 and read then: its baseline is done, next read at 09:00 and a bit.
const following = (mode: Mode = draftMode) =>
  Story.given(
    feed,
    started(mode),
    ReadDue.make({ read: 1 }),
    FeedRead.make({
      read: 1,
      title: "A synthetic blog",
      validators: { etag: '"v1"', lastModified: null },
      nextReadAt: at("2026-11-30T09:00:00Z"),
    }),
    ItemsFound.make({ make: [], skipped: [{ digest: "old-1", reason: "existing" }] }),
  );

const nextRead = (iso: string) => nextReadAfter(feedId, at(iso));

const textOf = (item: Entry) => `${item.title}\n\n${item.link}`;
const made = (item: Entry) => {
  const postId = postIdOf(feedId, item.digest);
  return PostCreated.make({
    workspaceId: ws,
    authorId: author,
    content: { parts: [{ text: textOf(item), media: [], delaySeconds: 0 }] },
    targets: [
      {
        targetId: PostTargetId.make(`${postId}/social-account-mastodon`),
        socialAccountId: mastodon,
      },
    ],
  });
};
const itemOf = (digest: string) => Item.ref(itemKeyOf(feedId, digest));
const stillMember = [
  Story.call(Members.now, { userId: author }),
  Story.succeed(Members.now, { _tag: "Member", permissions: scheduler }),
] as const;

describe("following a feed", () => {
  it.effect("adding a feed counts it and reads it at once: what it holds now is never made", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      as(writer),
      Story.when(create()),
      Story.then(feed, started(), ReadDue.make({ read: 1 })),
      Story.then(follows, FeedFollowed.make({ feedId }), ReadAsked.make({ hour: "2026-11-30T08" })),
      Story.replied({ status: "active" as const }),
      Story.call(Reader.read, { ...readArgs, etag: null, lastModified: null }),
      Story.succeed(Reader.read, read([entry("a"), entry("b"), entry("a")])),
      Story.then(
        feed,
        FeedRead.make({
          read: 1,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T08:00:00Z"),
        }),
        ItemsFound.make({
          make: [],
          skipped: [
            { digest: "a", reason: "existing" },
            { digest: "b", reason: "existing" },
          ],
        }),
      ),
    ),
  );

  it.effect(
    "an address that is not HTTPS, holds credentials, or names the server's own network is refused",
    () =>
      story(
        as(writer),
        Story.when(create({ address: "http://blog.example.org/feed.xml" })),
        Story.rejected(FeedAddressRefused.make({ reason: "notHttps" })),
        Story.when(create({ address: "https://user:synthetic@blog.example.org/feed.xml" })),
        Story.rejected(FeedAddressRefused.make({ reason: "credentials" })),
        Story.when(create({ address: "https://192.168.1.10/feed.xml" })),
        Story.rejected(FeedAddressRefused.make({ reason: "notPublic" })),
        Story.when(create({ address: "https://localhost/feed.xml" })),
        Story.rejected(FeedAddressRefused.make({ reason: "notPublic" })),
        Story.when(create({ address: "https://[::1]/feed.xml" })),
        Story.rejected(FeedAddressRefused.make({ reason: "notPublic" })),
        Story.when(create({ address: "not an address" })),
        Story.rejected(FeedAddressRefused.make({ reason: "malformed" })),
        Story.then(feed),
      ),
  );

  it.effect("a template that names an unknown placeholder, or says nothing, is refused", () =>
    story(
      as(writer),
      Story.when(create({ template: "{title} {author}" })),
      Story.rejected(
        FeedTemplateInvalid.make({ reason: "unknownPlaceholder", placeholder: "author" }),
      ),
      Story.when(create({ template: "  \n " })),
      Story.rejected(FeedTemplateInvalid.make({ reason: "empty", placeholder: null })),
    ),
  );

  it.effect("a workspace follows ten feeds", () =>
    story(
      Story.given(
        follows,
        ...Array.from({ length: 10 }, (_, n) =>
          FeedFollowed.make({ feedId: FeedId.make(`feed-old-${n}`) }),
        ),
      ),
      as(writer),
      Story.when(create()),
      Story.rejected(TooManyFeeds.make({ allowed: 10 })),
    ),
  );

  it.effect(
    "a workspace's members have thirty addresses read an hour; the next hour starts again",
    () =>
      story(
        Story.clock("2026-11-30T08:59:30Z"),
        Story.given(
          follows,
          ...Array.from({ length: 30 }, () => ReadAsked.make({ hour: "2026-11-30T08" })),
        ),
        as(writer),
        Story.when(create()),
        Story.rejected(FeedReadsLimited.make({ retryAfterSeconds: 30 })),
      ),
  );

  it.effect("a feed on a queue needs post:schedule; a draft feed post:create", () =>
    story(
      as(writer),
      Story.when(create({ mode: { _tag: "Queue", queueId: null } })),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      as(["post:read"]),
      Story.when(create()),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );

  it.effect("another feed's id is refused", () =>
    story(
      Story.given(feed, started()),
      as(writer),
      Story.when(create()),
      Story.rejected(FeedExists.make({ feedId })),
    ),
  );
});

describe("a read that is due", () => {
  it.effect("makes each new item a draft, as whoever started the feed is now, once", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, { ...readArgs, etag: '"v1"' }),
      Story.succeed(Reader.read, read([entry("c"), entry("old-1")])),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
        ItemsFound.make({ make: [entry("c")], skipped: [] }),
      ),
      Story.then(itemOf("c"), ItemClaimed.make()),
      ...stillMember,
      Story.then(Post.ref(postIdOf(feedId, "c")), made(entry("c"))),
      Story.then(
        itemOf("c"),
        ItemRecorded.make({ outcome: "made", reason: null, postId: postIdOf(feedId, "c") }),
      ),
    ),
  );

  it.effect("twelve posts a UTC day: past them an item is too many, and never comes back", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.given(
        feed,
        ItemsFound.make({
          make: Array.from({ length: 11 }, (_, n) => entry(`made-${n}`)),
          skipped: [],
        }),
      ),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      // A feed lists its newest first: undated, the oldest is the last.
      Story.succeed(Reader.read, read([entry("e"), entry("d")])),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
        ItemsFound.make({ make: [entry("d")], skipped: [{ digest: "e", reason: "tooMany" }] }),
      ),
      Story.then(itemOf("d"), ItemClaimed.make()),
      ...stillMember,
      Story.then(Post.ref(postIdOf(feedId, "d")), made(entry("d"))),
      Story.then(
        itemOf("d"),
        ItemRecorded.make({ outcome: "made", reason: null, postId: postIdOf(feedId, "d") }),
      ),
    ),
  );

  it.effect("an item dated before the feed was added is never made", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, read([entry("f", { publishedAt: at("2026-11-29T10:00:00Z") })])),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
      ),
    ),
  );

  it.effect("an unchanged feed keeps its validators, and is read again an hour on", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, { _tag: "NotModified" }),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: null,
          validators: null,
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
      ),
    ),
  );

  it.effect(
    "a deadline that comes before the feed's time, or while it is paused, reads nothing",
    () =>
      story(
        Story.clock("2026-11-30T08:30:00Z"),
        following(),
        Story.when(ReadFeed.make({ feedId })),
        Story.then(feed),
        Story.clock("2026-11-30T09:30:00Z"),
        as(writer),
        Story.when(PauseFeed.make({ feedId })),
        Story.then(feed, FeedPaused.make()),
        Story.when(ReadFeed.make({ feedId })),
        Story.then(feed),
      ),
  );

  it.effect("a read recorded twice counts once", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(RecordRead.make({ feedId, read: 1, answer: { _tag: "NotModified" } })),
      Story.then(feed),
    ),
  );
});

describe("a read that fails", () => {
  it.effect("puts the feed off, as long as it has been failing, an hour at first", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, {
        _tag: "Failed",
        failure: "serverError",
        retryAfterMillis: null,
      }),
      Story.then(
        feed,
        FeedFailed.make({
          read: 2,
          failure: "serverError",
          failingSince: at("2026-11-30T09:00:00Z"),
          nextReadAt: at("2026-11-30T10:00:00Z"),
        }),
      ),
    ),
  );

  it.effect("a host's wait is kept, ten minutes at least", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, {
        _tag: "Failed",
        failure: "rateLimited",
        retryAfterMillis: 1000,
      }),
      Story.then(
        feed,
        FeedFailed.make({
          read: 2,
          failure: "rateLimited",
          failingSince: at("2026-11-30T09:00:00Z"),
          nextReadAt: at("2026-11-30T09:10:00Z"),
        }),
      ),
    ),
  );

  it.effect("a host that says the feed is gone (410) stops it", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, { _tag: "Failed", failure: "gone", retryAfterMillis: null }),
      Story.then(
        feed,
        FeedFailed.make({
          read: 2,
          failure: "gone",
          failingSince: at("2026-11-30T09:00:00Z"),
          nextReadAt: null,
        }),
        FeedStopped.make({ reason: "gone" }),
      ),
    ),
  );

  it.effect("seven days of failing stops it: not a feed when that is what it gave", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.given(
        feed,
        ReadDue.make({ read: 2 }),
        FeedFailed.make({
          read: 2,
          failure: "notAFeed",
          failingSince: at("2026-11-23T09:00:00Z"),
          nextReadAt: at("2026-11-30T09:00:00Z"),
        }),
      ),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 3 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, { _tag: "Failed", failure: "notAFeed", retryAfterMillis: null }),
      Story.then(
        feed,
        FeedFailed.make({
          read: 3,
          failure: "notAFeed",
          failingSince: at("2026-11-23T09:00:00Z"),
          nextReadAt: null,
        }),
        FeedStopped.make({ reason: "notAFeed" }),
      ),
    ),
  );
});

describe("a feed on a queue", () => {
  const queueId = QueueId.make("queue-gone");

  it.effect("a queue removed keeps the item as a draft, held back, and stops the feed", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following({ _tag: "Queue", queueId }),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, read([entry("g")])),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
        ItemsFound.make({ make: [entry("g")], skipped: [] }),
      ),
      Story.then(itemOf("g"), ItemClaimed.make()),
      ...stillMember,
      // A queue that is gone gives no time, so no month is claimed of billing.
      Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
      Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
      ...stillMember,
      Story.then(Post.ref(postIdOf(feedId, "g")), made(entry("g"))),
      Story.then(
        itemOf("g"),
        ItemRecorded.make({
          outcome: "heldBack",
          reason: "queueGone",
          postId: postIdOf(feedId, "g"),
        }),
      ),
      Story.then(feed, FeedStopped.make({ reason: "queueGone" })),
    ),
  );
});

describe("whoever started the feed", () => {
  it.effect("gone, the feed stops, and its item waits for a claim to run out", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      following(),
      Story.when(ReadFeed.make({ feedId })),
      Story.then(feed, ReadDue.make({ read: 2 })),
      Story.call(Reader.read, {}),
      Story.succeed(Reader.read, read([entry("h")])),
      Story.then(
        feed,
        FeedRead.make({
          read: 2,
          title: "A synthetic blog",
          validators: { etag: '"v1"', lastModified: null },
          nextReadAt: nextRead("2026-11-30T09:00:00Z"),
        }),
        ItemsFound.make({ make: [entry("h")], skipped: [] }),
      ),
      Story.then(itemOf("h"), ItemClaimed.make()),
      Story.call(Members.now, { userId: author }),
      Story.succeed(Members.now, { _tag: "Gone" }),
      // The item is recorded before the feed stops: no claim is left standing for an erasure to wait on.
      Story.then(
        itemOf("h"),
        ItemRecorded.make({ outcome: "skipped", reason: "starterGone", postId: null }),
      ),
      Story.then(feed, FeedStopped.make({ reason: "starterGone" })),
    ),
  );

  it.effect(
    "resumed by another member, a feed whose starter left acts as them, from a fresh baseline",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        following(),
        Story.given(feed, FeedStopped.make({ reason: "starterGone" })),
        as(writer, "user-other"),
        Story.when(ResumeFeed.make({ feedId, workspaceId: ws })),
        Story.then(
          feed,
          FeedResumed.make({ starter: { userId: UserId.make("user-other") } }),
          ReadDue.make({ read: 2 }),
        ),
        Story.then(follows, ReadAsked.make({ hour: "2026-11-30T09" })),
        Story.call(Reader.read, {}),
        Story.succeed(Reader.read, read([entry("i")])),
        Story.then(
          feed,
          FeedRead.make({
            read: 2,
            title: "A synthetic blog",
            validators: { etag: '"v1"', lastModified: null },
            nextReadAt: nextRead("2026-11-30T09:00:00Z"),
          }),
          ItemsFound.make({ make: [], skipped: [{ digest: "i", reason: "existing" }] }),
        ),
      ),
  );
});

describe("items", () => {
  const key = itemKeyOf(feedId, "j");

  it.effect(
    "an item made is never made again; a claim younger than 23 hours goes again; an older one is abandoned",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(feed, started()),
        Story.when(ClaimItem.make({ feedId, itemKey: key })),
        Story.then(Item.ref(key), ItemClaimed.make()),
        Story.replied({ go: true }),
        Story.clock("2026-11-30T20:00:00Z"),
        Story.when(ClaimItem.make({ feedId, itemKey: key })),
        Story.replied({ go: true }),
        Story.clock("2026-12-01T09:00:00Z"),
        Story.when(ClaimItem.make({ feedId, itemKey: key })),
        Story.then(Item.ref(key), ItemAbandoned.make()),
        Story.replied({ go: false }),
      ),
  );

  it.effect("a recorded item answers no", () =>
    story(
      Story.given(feed, started()),
      Story.given(
        Item.ref(key),
        ItemClaimed.make(),
        ItemRecorded.make({ outcome: "made", reason: null, postId: postIdOf(feedId, "j") }),
      ),
      Story.when(ClaimItem.make({ feedId, itemKey: key })),
      Story.then(Item.ref(key)),
      Story.replied({ go: false }),
    ),
  );

  it.effect(
    "a feed gone or stopped claims nothing, so a read in flight when its feed went makes no post",
    () =>
      story(
        Story.when(ClaimItem.make({ feedId, itemKey: key })),
        Story.then(Item.ref(key)),
        Story.replied({ go: false }),
        Story.given(feed, started(), FeedStopped.make({ reason: "starterGone" })),
        Story.when(ClaimItem.make({ feedId, itemKey: key })),
        Story.then(Item.ref(key)),
        Story.replied({ go: false }),
      ),
  );
});

describe("changing, moving and removing a feed", () => {
  it.effect("a change applies from the next read", () =>
    story(
      following(),
      as(writer),
      Story.when(
        ChangeFeed.make({
          feedId,
          mode: draftMode,
          socialAccounts: [{ socialAccountId: mastodon }],
          template: "{title}",
        }),
      ),
      Story.then(
        feed,
        FeedChanged.make({
          mode: draftMode,
          socialAccounts: [{ socialAccountId: mastodon }],
          template: "{title}",
        }),
      ),
      Story.replied({ status: "active" as const }),
      Story.when(
        ChangeFeed.make({
          feedId,
          mode: draftMode,
          socialAccounts: [{ socialAccountId: mastodon }],
          template: "{nope}",
        }),
      ),
      Story.rejected(
        FeedTemplateInvalid.make({ reason: "unknownPlaceholder", placeholder: "nope" }),
      ),
    ),
  );

  it.effect("moved, a feed starts again from a baseline at its new address", () =>
    story(
      Story.clock("2026-11-30T09:30:00Z"),
      following(),
      as(writer),
      Story.when(
        MoveFeed.make({
          feedId,
          workspaceId: ws,
          address: "https://news.example.org/atom.xml#top",
        }),
      ),
      Story.then(
        feed,
        FeedMoved.make({ address: "https://news.example.org/atom.xml" }),
        ReadDue.make({ read: 2 }),
      ),
      Story.then(follows, ReadAsked.make({ hour: "2026-11-30T09" })),
      Story.call(Reader.read, { address: "https://news.example.org/atom.xml", etag: null }),
      Story.succeed(Reader.read, { _tag: "Failed", failure: "timeout", retryAfterMillis: null }),
      Story.then(
        feed,
        FeedFailed.make({
          read: 2,
          failure: "timeout",
          failingSince: at("2026-11-30T09:30:00Z"),
          nextReadAt: at("2026-11-30T10:30:00Z"),
        }),
      ),
    ),
  );

  it.effect("removed, a feed no longer counts; another workspace's is not found", () =>
    story(
      following(),
      Story.given(follows, FeedFollowed.make({ feedId })),
      as(writer),
      Story.when(RemoveFeed.make({ feedId })),
      Story.then(feed, FeedRemoved.make()),
      Story.then(follows, Unfollowed.make({ feedId })),
      Story.when(PauseFeed.make({ feedId })),
      Story.rejected(FeedNotFound.make({ feedId })),
    ),
  );

  it.effect("a member who may not write posts changes no feed", () =>
    story(
      following(),
      as(contributor.filter((permission) => permission !== "post:create")),
      Story.when(RemoveFeed.make({ feedId })),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );
});
