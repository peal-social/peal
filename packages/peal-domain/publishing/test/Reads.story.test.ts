import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { subjectOf } from "../src/Approval/Subject.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { commandOf, itemOf, repeatsWithin } from "../src/Import/Batch.ts";
import { Lookup } from "../src/Lookup/Lookup.query.ts";
import { LookupFailed, Lookups } from "../src/Lookup/Lookups.external.ts";
import { PostCancelled } from "../src/Post/CancelPost.command.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostDeleted } from "../src/Post/DeletePost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import { ApprovalRequested } from "../src/Post/SchedulePost.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { Validation } from "../src/Post/Validation.query.ts";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import type { QueueId } from "../src/Queue/Slot.id.ts";
import { ThreadStarted } from "../src/Review/AddComment.command.ts";
import { Link } from "../src/Review/Link.aggregate.ts";
import { linkIdOf } from "../src/Review/Link.id.ts";
import { LinkClosed } from "../src/Review/LinkClosed.rejection.ts";
import { LinkNotFound } from "../src/Review/LinkNotFound.rejection.ts";
import { LinkMade } from "../src/Review/MakeLink.command.ts";
import { LinkRevoked } from "../src/Review/RevokeLink.command.ts";
import { Thread } from "../src/Review/Thread.aggregate.ts";
import { ThreadId } from "../src/Review/Thread.id.ts";
import { Visit } from "../src/Review/Visit.query.ts";
import { Visitor } from "../src/Review/Visitor.context.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { UnknownSocialAccounts } from "../src/Rules/UnknownSocialAccounts.rejection.ts";
import type { When } from "../src/Schedule/Schedule.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import {
  as,
  at,
  author,
  created,
  hello,
  known,
  mastodon,
  november,
  oneTarget,
  paris,
  post,
  postId,
  scheduleAt,
  scheduled,
  scheduler,
  socialAccounts,
  story,
  text,
  told,
  ws,
} from "./fixtures.ts";

// Synthetic ids, tokens and text only.

const nine = "2026-11-30T09:00:00Z";

/**
 * The story's clock, as a query reads it: a story's clock times commands,
 * and a query reads the time from `Clock`, which this sets to the same.
 */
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
const ten = "2026-11-30T10:00:00Z";
const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const check = (
  over: Partial<{
    postId: PostId;
    content: Content;
    targets: ReadonlyArray<Destination>;
    when: When | null;
    queueId: QueueId | null;
    allowDuplicate: boolean;
  }> = {},
) => ({
  postId,
  workspaceId: ws,
  content: hello,
  targets: oneTarget,
  when: instant(ten),
  queueId: null,
  allowDuplicate: false,
  ...over,
});

describe("checking a post without saving it", () => {
  it.effect("a draft is checked as a draft: only what a draft must hold", () =>
    story(
      Story.clock(nine),
      queriedAt(nine),
      as(scheduler),
      known({ socialAccounts: [] }),
      Story.query(Validation, check({ when: null, content: text("x".repeat(600)) }), {
        sendable: true,
        violations: [],
        time: null,
        awaitsApproval: false,
      }),
    ),
  );

  it.effect("with a time, every problem is answered at once", () => {
    const stranger = SocialAccountId.make("social-account-stranger");
    const missing = MediaAssetId.make("asset-missing");
    const content: Content = {
      parts: [
        { text: "x".repeat(501), media: [missing], delaySeconds: 0 },
        { text: " ", media: [], delaySeconds: 60 },
      ],
    };
    return story(
      Story.clock(nine),
      queriedAt(nine),
      as(scheduler),
      known(),
      Story.query(
        Validation,
        check({
          content,
          targets: [...oneTarget, { targetId: "target-9" as never, socialAccountId: stranger }],
          when: instant("2026-11-30T08:00:00Z"),
        }),
        (verdict) => {
          assert.isFalse(verdict.sendable);
          assert.deepStrictEqual(verdict.emptyParts, [2]);
          assert.deepStrictEqual(verdict.unknownSocialAccounts, [stranger]);
          assert.deepStrictEqual(verdict.unknownMedia, [missing]);
          assert.isTrue(
            verdict.violations.some(
              (each) => each._tag === "textTooLong" && each.socialAccountId === mastodon,
            ),
          );
          assert.strictEqual(verdict.time?._tag, "InPast");
        },
      ),
    );
  });

  it.effect(
    "another post sending the same words near the time is named, unless duplicates are allowed",
    () =>
      story(
        Story.clock(nine),
        queriedAt(nine),
        Story.given(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({
            postId: PostId.make("post-0"),
            digest: digestOf(hello),
            at: at(ten),
          }),
        ),
        as(scheduler),
        known(),
        Story.query(Validation, check(), {
          sendable: false,
          duplicates: [{ socialAccountId: mastodon, postId: PostId.make("post-0") }],
        }),
        Story.query(Validation, check({ allowDuplicate: true }), {
          sendable: true,
          duplicates: [],
        }),
        // A post never clashes with itself.
        Story.query(Validation, check({ postId: PostId.make("post-0") }), {
          sendable: true,
          duplicates: [],
        }),
      ),
  );

  it.effect("a queue's slot needs a time, and a queue the workspace does not have is named", () =>
    story(
      Story.clock(nine),
      queriedAt(nine),
      as(scheduler),
      known(),
      Story.query(Validation, check({ queueId: "queue-unknown" as never }), {
        sendable: false,
        queue: { _tag: "NotFound" },
      }),
      Story.query(Validation, check({ when: { _tag: "NextSlot" } }), {
        sendable: true,
        queue: null,
        time: null,
      }),
    ),
  );

  it.effect("where posts wait for an approval it says so, and refuses nothing for it", () =>
    story(
      Story.clock(nine),
      queriedAt(nine),
      Story.given(Settings.ref(ws), ApprovalsChosen.make({ approvals: "always" })),
      as(scheduler),
      known(),
      Story.query(Validation, check(), {
        sendable: true,
        awaitsApproval: true,
        time: { _tag: "Kept", at: at(ten), timeZone: paris },
      }),
    ),
  );

  it.effect("one who may not write posts is refused", () =>
    story(
      as(["post:read"]),
      known(),
      Story.query(Validation, check()),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );
});

describe("an import's rows against each other", () => {
  it("a row sending what an earlier row sends to the same social account near its time is named", () => {
    const now = DateTime.makeUnsafe(nine);
    const row = (accounts: ReadonlyArray<string>, allowDuplicate = false) =>
      itemOf({
        text: "Hello",
        socialAccountIds: accounts,
        media: [],
        when: instant(ten),
        allowDuplicate,
        key: null,
      });
    const items = [
      row(["social-account-mastodon"]),
      row(["social-account-bluesky"]),
      row(["social-account-bluesky", "social-account-mastodon"]),
      row(["social-account-mastodon"], true),
    ];
    assert.deepStrictEqual(repeatsWithin(items, now), [
      { index: 2, earlier: 0, socialAccountIds: [mastodon] },
    ]);
    // Each row's post is checked as any post is (`Validation`), under the id its key makes.
    assert.strictEqual(commandOf(ws, "import-1#1", items[0]!).postId.startsWith("post-"), true);
  });
});

describe("a visitor opening a review link", () => {
  const token = "token-synthetic-visit";
  const linkId = linkIdOf(token);
  const link = Link.ref(linkId);
  const maker = UserId.make("user-of-ws-1");
  const expiresAt = DateTime.makeUnsafe("2026-12-14T09:00:00Z");
  const made = (access: "view" | "comment" | "approve") =>
    LinkMade.make({ workspaceId: ws, postId, access, madeBy: maker, expiresAt });
  const asVisitor = Story.provide(Visitor, { addressDigest: "address-digest-synthetic" });
  const waiting = ApprovalRequested.make({
    requestId: requestIdOf(postId, 1),
    subjectHash: subjectOf(hello, oneTarget),
    requestedBy: author,
    asker: "person",
    schedule: scheduleAt(ten),
    revision: 1,
    slot: null,
    month: november,
    freed: { slot: null, month: null },
  });
  const other = linkIdOf("token-synthetic-other");
  const threadId = ThreadId.make("thread-visit");
  // The social accounts model, as it names the post's accounts.
  const named = Directory.toLayer(
    Effect.succeed({
      lookUp: ({ socialAccountIds }) =>
        Effect.succeed({
          socialAccounts: socialAccountIds.includes(mastodon)
            ? [
                {
                  socialAccountId: mastodon,
                  platform: "mastodon" as const,
                  login: null,
                  name: "Synthetic Mastodon",
                },
              ]
            : [],
          files: [],
        }),
    }),
  );
  const visiting = Story.make(Publishing, {
    layer: PublishingHandlers.pipe(
      Layer.provide(named),
      Layer.provide(MemoryPostIndex),
      Layer.provide(told),
    ),
    stub: [Platform, Allowance, Files, Members, Reader, Likes, Responder, Lookups, Reach],
  });

  it.effect(
    "a link that approves shows the post, the approval to decide on, the threads, and what the visitor's writes repeat",
    () =>
      visiting(
        Story.clock(nine),
        queriedAt(nine),
        Story.given(post, created(), waiting),
        Story.given(link, made("approve")),
        Story.given(
          Thread.ref(threadId),
          ThreadStarted.make({
            workspaceId: ws,
            postId,
            anchor: null,
            author: { _tag: "Visitor", linkId: other, name: "Sam" },
            text: "Lovely",
          }),
        ),
        asVisitor,
        Story.query(Visit, { linkId }, (visited) => {
          assert.strictEqual(visited.postId, postId);
          assert.strictEqual(visited.access, "approve");
          assert.deepStrictEqual(visited.content, hello);
          assert.deepStrictEqual(visited.socialAccountIds, [mastodon]);
          assert.deepStrictEqual(visited.accounts, [
            {
              socialAccountId: mastodon,
              platform: "mastodon",
              name: "Synthetic Mastodon",
              options: null,
            },
          ]);
          assert.strictEqual(visited.status, "PendingApproval");
          assert.deepStrictEqual(visited.approval, {
            requestId: requestIdOf(postId, 1),
            subjectHash: subjectOf(hello, oneTarget),
          });
          assert.strictEqual(visited.addressDigest, "address-digest-synthetic");
          assert.strictEqual(visited.window, "2026-11-30T09:00");
          // Another visitor's link is never shown: only the name they gave.
          assert.deepStrictEqual(
            visited.threads.map((thread) => thread.comments.map((comment) => comment.author)),
            [[{ _tag: "Visitor", name: "Sam" }]],
          );
          assert.isFalse(JSON.stringify(visited).includes(other));
        }),
        Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
        Story.returned(Directory.lookUp, {
          socialAccounts: [
            {
              socialAccountId: mastodon,
              platform: "mastodon",
              login: null,
              name: "Synthetic Mastodon",
            },
          ],
          files: [],
        }),
      ),
  );

  it.effect("a link that only shows the post shows neither the threads nor the approval", () =>
    visiting(
      Story.clock(nine),
      queriedAt(nine),
      Story.given(post, created(), waiting),
      Story.given(link, made("view")),
      asVisitor,
      Story.query(Visit, { linkId }, { access: "view", approval: null, threads: [] }),
      Story.call(Directory.lookUp, { socialAccountIds: [mastodon] }),
      Story.returned(Directory.lookUp, {
        socialAccounts: [
          {
            socialAccountId: mastodon,
            platform: "mastodon",
            login: null,
            name: "Synthetic Mastodon",
          },
        ],
        files: [],
      }),
    ),
  );

  it.effect(
    "a link never made is not found; one revoked, or whose post went out, was cancelled or deleted, is closed",
    () =>
      story(
        Story.clock(nine),
        queriedAt(nine),
        Story.given(post, created(), scheduled(ten)),
        asVisitor,
        Story.query(Visit, { linkId }),
        Story.rejected(LinkNotFound.make()),
        Story.given(link, made("view"), LinkRevoked.make()),
        Story.query(Visit, { linkId }),
        Story.rejected(LinkClosed.make({ reason: "revoked" })),
        Story.given(
          Link.ref(other),
          LinkMade.make({ workspaceId: ws, postId, access: "view", madeBy: maker, expiresAt }),
        ),
        Story.given(post, PostCancelled.make({ freed: { slot: null, month: null } })),
        Story.query(Visit, { linkId: other }),
        Story.rejected(LinkClosed.make({ reason: "cancelled" })),
        Story.given(post, PostDeleted.make()),
        Story.query(Visit, { linkId: other }),
        Story.rejected(LinkClosed.make({ reason: "deleted" })),
      ),
  );
});

describe("asking a social account's platform", () => {
  const pinterest = SocialAccountId.make("social-account-pinterest");
  const youtube = SocialAccountId.make("social-account-youtube");
  const linkedin = SocialAccountId.make("social-account-linkedin");
  const playlists = [{ id: "PLsynthetic", title: "Synthetic list", privacy: "public" }];
  const page = {
    name: "Synthetic Page",
    urn: "urn:li:organization:1",
    vanityName: "synthetic-page",
  };
  const directory = Directory.toLayer(
    Effect.succeed({
      lookUp: ({ socialAccountIds }) =>
        Effect.succeed({
          socialAccounts: [
            ...socialAccounts,
            { socialAccountId: pinterest, platform: "pinterest" as const, login: null },
            { socialAccountId: youtube, platform: "youtube" as const, login: null },
            {
              socialAccountId: linkedin,
              platform: "linkedin" as const,
              login: "linkedinPage" as const,
            },
          ].filter((account) => socialAccountIds.includes(account.socialAccountId)),
          files: [],
        }),
    }),
  );
  const lookups = Lookups.toLayer(
    Effect.succeed({
      look: ({ ask }) =>
        ask._tag === "PinterestBoards"
          ? Effect.succeed({
              _tag: "PinterestBoards" as const,
              boards: [{ id: "1", name: "Synthetic board", privacy: "PUBLIC" }],
              cursor: null,
            })
          : ask._tag === "YouTubePlaylists"
            ? Effect.succeed({
                _tag: "YouTubePlaylists" as const,
                playlists,
                cursor: "synthetic-next",
              })
            : ask._tag === "YouTubeVideoCategories"
              ? Effect.succeed({
                  _tag: "YouTubeVideoCategories" as const,
                  categories: [{ id: "22", title: "People & Blogs" }],
                })
              : ask._tag === "LinkedInOrganizations"
                ? Effect.succeed({ _tag: "LinkedInOrganizations" as const, organizations: [page] })
                : Effect.fail(LookupFailed.make({ reason: "notSupported" })),
    }),
  );
  const asking = Story.make(Publishing, {
    layer: PublishingHandlers.pipe(
      Layer.provide(Layer.mergeAll(directory, lookups)),
      Layer.provide(MemoryPostIndex),
      Layer.provide(told),
    ),
    stub: [Platform, Allowance, Files, Members, Reader, Likes, Responder, Reach],
  });

  it.effect("a Pinterest account's boards come from its platform, through the account's port", () =>
    asking(
      as(scheduler),
      Story.query(
        Lookup,
        { socialAccountId: pinterest, ask: { _tag: "PinterestBoards", cursor: null } },
        {
          _tag: "PinterestBoards",
          boards: [{ id: "1", name: "Synthetic board", privacy: "PUBLIC" }],
          cursor: null,
        },
      ),
      Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [pinterest] }),
      Story.returned(Directory.lookUp, {
        socialAccounts: [{ socialAccountId: pinterest, platform: "pinterest", login: null }],
        files: [],
      }),
      Story.call(Lookups.look, { socialAccountId: pinterest, platform: "pinterest" }),
      Story.returned(Lookups.look, {
        _tag: "PinterestBoards",
        boards: [{ id: "1", name: "Synthetic board", privacy: "PUBLIC" }],
        cursor: null,
      }),
    ),
  );

  it.effect(
    "an ask of another platform's is not supported, and an account the workspace lacks is unknown",
    () =>
      asking(
        as(scheduler),
        Story.query(Lookup, {
          socialAccountId: mastodon,
          ask: { _tag: "PinterestBoards", cursor: null },
        }),
        Story.rejected(LookupFailed.make({ reason: "notSupported" })),
        Story.call(Directory.lookUp, { socialAccountIds: [mastodon] }),
        Story.returned(Directory.lookUp, { socialAccounts: [socialAccounts[0]!], files: [] }),
        Story.query(Lookup, {
          socialAccountId: SocialAccountId.make("social-account-stranger"),
          ask: { _tag: "Restrictions" },
        }),
        Story.rejected(
          UnknownSocialAccounts.make({
            socialAccountIds: [SocialAccountId.make("social-account-stranger")],
          }),
        ),
        Story.call(Directory.lookUp, {}),
        Story.returned(Directory.lookUp, { socialAccounts: [], files: [] }),
      ),
  );

  it.effect("a YouTube channel's playlists come from its platform", () =>
    asking(
      as(scheduler),
      Story.query(
        Lookup,
        { socialAccountId: youtube, ask: { _tag: "YouTubePlaylists", cursor: null } },
        {
          _tag: "YouTubePlaylists",
          playlists,
          cursor: "synthetic-next",
        },
      ),
      Story.call(Directory.lookUp, { socialAccountIds: [youtube] }),
      Story.returned(Directory.lookUp, {
        socialAccounts: [{ socialAccountId: youtube, platform: "youtube", login: null }],
        files: [],
      }),
      Story.call(Lookups.look, {
        socialAccountId: youtube,
        platform: "youtube",
        ask: { _tag: "YouTubePlaylists", cursor: null },
      }),
      Story.returned(Lookups.look, {
        _tag: "YouTubePlaylists",
        playlists,
        cursor: "synthetic-next",
      }),
    ),
  );

  it.effect(
    "the categories a YouTube video can be filed under come from its platform, for the country and language asked",
    () =>
      asking(
        as(scheduler),
        Story.query(
          Lookup,
          {
            socialAccountId: youtube,
            ask: { _tag: "YouTubeVideoCategories", regionCode: "FR", language: "fr" },
          },
          {
            _tag: "YouTubeVideoCategories",
            categories: [{ id: "22", title: "People & Blogs" }],
          },
        ),
        Story.call(Directory.lookUp, { socialAccountIds: [youtube] }),
        Story.returned(Directory.lookUp, {
          socialAccounts: [{ socialAccountId: youtube, platform: "youtube", login: null }],
          files: [],
        }),
        Story.call(Lookups.look, {
          platform: "youtube",
          ask: { _tag: "YouTubeVideoCategories", regionCode: "FR", language: "fr" },
        }),
        Story.returned(Lookups.look, {
          _tag: "YouTubeVideoCategories",
          categories: [{ id: "22", title: "People & Blogs" }],
        }),
      ),
  );

  it.effect("a LinkedIn page, by the name in its address, comes from its platform", () =>
    asking(
      as(scheduler),
      Story.query(
        Lookup,
        {
          socialAccountId: linkedin,
          ask: { _tag: "LinkedInOrganizations", vanityName: "synthetic-page" },
        },
        {
          _tag: "LinkedInOrganizations",
          organizations: [page],
        },
      ),
      Story.call(Directory.lookUp, { socialAccountIds: [linkedin] }),
      Story.returned(Directory.lookUp, {
        socialAccounts: [
          { socialAccountId: linkedin, platform: "linkedin", login: "linkedinPage" },
        ],
        files: [],
      }),
      Story.call(Lookups.look, {
        platform: "linkedin",
        ask: { _tag: "LinkedInOrganizations", vanityName: "synthetic-page" },
      }),
      Story.returned(Lookups.look, { _tag: "LinkedInOrganizations", organizations: [page] }),
    ),
  );

  it.effect(
    "a YouTube ask of another platform's account is not supported, and the platform is never asked",
    () =>
      asking(
        as(scheduler),
        Story.query(Lookup, {
          socialAccountId: pinterest,
          ask: { _tag: "YouTubePlaylists", cursor: null },
        }),
        Story.rejected(LookupFailed.make({ reason: "notSupported" })),
        Story.call(Directory.lookUp, { socialAccountIds: [pinterest] }),
        Story.returned(Directory.lookUp, {
          socialAccounts: [{ socialAccountId: pinterest, platform: "pinterest", login: null }],
          files: [],
        }),
      ),
  );

  it.effect(
    "a LinkedIn ask of another platform's account is not supported, and the platform is never asked",
    () =>
      asking(
        as(scheduler),
        Story.query(Lookup, {
          socialAccountId: youtube,
          ask: { _tag: "LinkedInOrganizations", vanityName: "synthetic-page" },
        }),
        Story.rejected(LookupFailed.make({ reason: "notSupported" })),
        Story.call(Directory.lookUp, { socialAccountIds: [youtube] }),
        Story.returned(Directory.lookUp, {
          socialAccounts: [{ socialAccountId: youtube, platform: "youtube", login: null }],
          files: [],
        }),
      ),
  );

  it.effect("one who may not write posts is refused", () =>
    asking(
      as(["post:read"]),
      Story.query(Lookup, { socialAccountId: pinterest, ask: { _tag: "TikTokCreator" } }),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );
});
