import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { FeedStarted } from "../src/Feeds/CreateFeed.command.ts";
import { Feed } from "../src/Feeds/Feed.aggregate.ts";
import { FeedId } from "../src/Feeds/Feed.id.ts";
import { FeedItems } from "../src/Feeds/FeedItems.view.ts";
import { FeedAddressRefused } from "../src/Feeds/FeedAddressRefused.rejection.ts";
import { FeedTemplateInvalid } from "../src/Feeds/FeedTemplateInvalid.rejection.ts";
import { Item, ItemClaimed, ItemRecorded } from "../src/Feeds/Item.aggregate.ts";
import { itemKeyOf } from "../src/Feeds/Item.id.ts";
import { PreviewFeed } from "../src/Feeds/PreviewFeed.query.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { ItemsFound } from "../src/Feeds/RecordRead.command.ts";
import { FollowUpArmed } from "../src/FollowUps/ArmFollowUp.command.ts";
import { FollowUp } from "../src/FollowUps/FollowUp.aggregate.ts";
import { FollowUpId } from "../src/FollowUps/FollowUp.id.ts";
import { FollowUpRule } from "../src/FollowUps/FollowUpRule.aggregate.ts";
import { FollowUpRuleId } from "../src/FollowUps/FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "../src/FollowUps/FollowUpRuleNotFound.rejection.ts";
import { RuleCount } from "../src/FollowUps/RuleCount.aggregate.ts";
import { RuleFollowUps } from "../src/FollowUps/RuleFollowUps.view.ts";
import { RuleReach } from "../src/FollowUps/RuleReach.query.ts";
import { FollowUpRuleStarted, RuleCounted } from "../src/FollowUps/StartFollowUpRule.command.ts";
import { RuleUncounted } from "../src/FollowUps/RuleCount.aggregate.ts";
import { Maker } from "../src/Post/Maker.view.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { OccurrenceMade } from "../src/Recycling/RecordOccurrence.command.ts";
import { RecyclingRule } from "../src/Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRuleId } from "../src/Recycling/RecyclingRule.id.ts";
import { RecyclingRuleCounted, RecyclingRuleUncounted, RecyclingRules } from "../src/Recycling/RecyclingRules.aggregate.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Saved } from "../src/Saved/Saved.aggregate.ts";
import { Shelf } from "../src/Saved/Shelf.view.ts";
import { as, at, author, created, hello, mastodon, post, postId, scheduler, story, t1, t2, told, ws } from "./fixtures.ts";
import * as Layer from "effect/Layer";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";

// Synthetic ids, addresses and text only.

// The social accounts model and the web, answering as the stories need: queries run them, never a stub.
const linkedin = SocialAccountId.make("social-account-linkedin");
const directory = Directory.toLayer(
  Effect.succeed({
    lookUp: ({ socialAccountIds }) =>
      Effect.succeed({
        socialAccounts: [
          { socialAccountId: mastodon, platform: "mastodon" as const, login: null },
          { socialAccountId: linkedin, platform: "linkedin" as const, login: null },
        ].filter((account) => socialAccountIds.includes(account.socialAccountId)),
        files: [],
      }),
  }),
);
const reader = Reader.toLayer(
  Effect.succeed({
    read: () =>
      Effect.succeed({ _tag: "Read" as const, title: "Synthetic news", etag: null, lastModified: null, items: [entryOf("a"), entryOf("b")] }),
  }),
);
const asking = Story.make(Publishing, {
  layer: PublishingHandlers.pipe(Layer.provide(Layer.mergeAll(directory, reader)), Layer.provide(MemoryPostIndex), Layer.provide(told)),
  stub: [Platform, Allowance, Files, Members, Likes, Responder, Lookups, Reach],
});

const nine = "2026-11-30T09:00:00Z";
const queriedAt = (iso: string) => {
  const millis = Date.parse(iso);
  return Story.provide(Clock.Clock, {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.succeed(millis),
    currentTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
    currentTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
    monotonicTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
    sleep: () => Effect.void,
  });
};

const recyclingId = RecyclingRuleId.make("recycling-1");
const ruleId = FollowUpRuleId.make("follow-1");
const feedId = FeedId.make("feed-1");
const address = "https://news.example/feed.xml";
function entryOf(digest: string) {
  return {
  digest,
  title: `Title ${digest}`,
  link: `https://news.example/${digest}`,
  summary: null,
  picture: null,
    publishedAt: at(nine),
  };
}
const entry = entryOf;

describe("the workspace's ended rules", () => {
  it.effect("an ended recycling or follow-up rule leaves the running list for the ended one", () =>
    story(
      Story.given(RecyclingRules.ref(ws), new RecyclingRuleCounted({ ruleId: recyclingId }), new RecyclingRuleUncounted({ ruleId: recyclingId })),
      Story.given(RuleCount.ref(ws), new RuleCounted({ ruleId }), new RuleUncounted({ ruleId })),
      Story.view(Shelf, Saved.ref(ws), (v) => {
        assert.deepStrictEqual(v.recyclingRule, []);
        assert.deepStrictEqual(v.endedRecyclingRule, [recyclingId]);
        assert.deepStrictEqual(v.followUpRule, []);
        assert.deepStrictEqual(v.endedFollowUpRule, [ruleId]);
      }),
    ),
  );
});

describe("the rule that made a post", () => {
  const occurrence = PostId.make(`${recyclingId}/occurrence/2`);
  const fromFeed = PostId.make("feed-feed-1-abc");

  it.effect("names the recycling rule of an occurrence and the feed of an item; a member's post names none", () =>
    story(
      Story.given(Post.ref(occurrence), created()),
      Story.given(Post.ref(fromFeed), created()),
      Story.given(post, created()),
      Story.given(
        RecyclingRule.ref(recyclingId),
        new OccurrenceMade({ occurrence: 2, postId: occurrence, dueAt: at(nine), at: at(nine), nextDueAt: null }),
      ),
      Story.given(Item.ref(itemKeyOf(feedId, "abc")), new ItemClaimed(), new ItemRecorded({ outcome: "made", reason: null, postId: fromFeed })),
      as(["post:read"]),
      Story.view(Maker, occurrence, { _tag: "Recycling", ruleId: recyclingId, occurrence: 2 }),
      Story.view(Maker, fromFeed, { _tag: "Feed", feedId }),
      Story.view(Maker, postId, Story.none),
    ),
  );
});

describe("a feed's items", () => {
  it.effect("lists what each read found, newest first, and what became of each", () =>
    story(
      Story.given(
        Feed.ref(feedId),
        new FeedStarted({
          workspaceId: ws,
          address,
          mode: { _tag: "Draft" },
          socialAccounts: [{ socialAccountId: mastodon }],
          template: "{title}",
          starter: { userId: author },
        }),
        new ItemsFound({ make: [entry("a"), entry("b")], skipped: [{ digest: "old", reason: "existing" }] }),
      ),
      Story.given(Item.ref(itemKeyOf(feedId, "a")), new ItemClaimed(), new ItemRecorded({ outcome: "made", reason: null, postId })),
      Story.given(Item.ref(itemKeyOf(feedId, "b")), new ItemClaimed()),
      as(["post:read"]),
      Story.view(FeedItems, feedId, (v) => {
        assert.deepStrictEqual(
          v.items.map((item) => [item.digest, item.outcome, item.postId]),
          [
            ["old", "skipped", null],
            ["b", "claimed", null],
            ["a", "made", postId],
          ],
        );
      }),
    ),
  );
});

describe("previewing a feed", () => {
  it.effect("reads the address once and writes its newest items with the template, keeping nothing", () =>
    asking(
      queriedAt(nine),
      as(scheduler),
      Story.query(PreviewFeed, { address, template: "{title} {link}" }, (preview) => {
        assert.strictEqual(preview._tag, "Read");
        if (preview._tag !== "Read") return;
        assert.strictEqual(preview.title, "Synthetic news");
        assert.deepStrictEqual(
          preview.items.map((item) => item.text),
          ["Title a https://news.example/a", "Title b https://news.example/b"],
        );
      }),
      Story.call(Reader.read, { address, etag: null, lastModified: null }),
      Story.returned(Reader.read, { _tag: "Read", title: "Synthetic news", etag: null, lastModified: null, items: [entry("a"), entry("b")] }),
    ),
  );

  it.effect("an address Peal does not read, a template that writes nothing, or no post:create is refused", () =>
    asking(
      queriedAt(nine),
      as(scheduler),
      Story.query(PreviewFeed, { address: "http://news.example/feed.xml", template: null }),
      Story.rejected(new FeedAddressRefused({ reason: "notHttps" })),
      Story.query(PreviewFeed, { address, template: "{nope}" }),
      Story.rejected(new FeedTemplateInvalid({ reason: "unknownPlaceholder", placeholder: "nope" })),
      as(["post:read"]),
      Story.query(PreviewFeed, { address, template: null }),
      Story.rejected(new MissingPermission({ permission: "post:create" })),
    ),
  );
});

describe("where a follow-up rule acts", () => {
  const started = new FollowUpRuleStarted({
    workspaceId: ws,
    scope: { _tag: "Post", postId },
    comment: "Thanks for reading",
    repost: true,
    trigger: { _tag: "Delay", minutes: 60 },
    starter: { userId: author },
    approval: { _tag: "NotNeeded" },
  });

  it.effect("each of its post's accounts, with what its platform carries", () =>
    asking(
      queriedAt(nine),
      Story.given(post, created(hello, [{ targetId: t1, socialAccountId: mastodon }, { targetId: t2, socialAccountId: linkedin }])),
      Story.given(FollowUpRule.ref(ruleId), started),
      as(["post:read"]),
      Story.query(RuleReach, { ruleId }, {
        accounts: [
          { socialAccountId: mastodon, platform: "mastodon", comment: true, repost: true },
          { socialAccountId: linkedin, platform: "linkedin", comment: false, repost: false },
        ],
      }),
      Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon, linkedin] }),
      Story.returned(Directory.lookUp, {
        socialAccounts: [
          { socialAccountId: mastodon, platform: "mastodon", login: null },
          { socialAccountId: linkedin, platform: "linkedin", login: null },
        ],
        files: [],
      }),
    ),
  );

  it.effect("a rule of another workspace, or none, is not found", () =>
    asking(
      queriedAt(nine),
      as(["post:read"]),
      Story.query(RuleReach, { ruleId }),
      Story.rejected(new FollowUpRuleNotFound({ ruleId })),
    ),
  );

  it.effect("lists the follow-ups it armed, newest first", () =>
    story(
      Story.given(
        FollowUp.ref(FollowUpId.make(`${t1}/comment`)),
        new FollowUpArmed({
          workspaceId: ws,
          ruleId,
          postId,
          targetId: t1,
          socialAccountId: mastodon,
          platformPostId: "status-synthetic",
          kind: "comment",
          liveAt: at(nine),
          until: at("2026-12-01T09:00:00Z"),
          dueAt: at("2026-11-30T10:00:00Z"),
        }),
      ),
      as(["post:read"]),
      Story.view(RuleFollowUps, ruleId, { workspaceId: ws, followUps: [FollowUpId.make(`${t1}/comment`)] }),
    ),
  );
});

